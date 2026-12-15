from decimal import Decimal
import re
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from ..agents import parse_draft
from ..evidence import explicit_intent, imposed_decision, needs_review, outside_term, signals
from ..gigachat import GigaChatClient
from ..validation import InvalidAgentOutput
from .prompts import LAB_PROMPT
from .schemas import Clause, Comparison, Finding, LabContext, LabResult, Pitfalls, Program

RISKS = {"drop": "damage", "water": "liquid", "voltage": "voltage"}
EVENTS = {
    "drop": "падение", "water": "попадание жидкости", "voltage": "перепад напряжения",
    "defect": "производственный дефект", "theft": "кража",
    "intent": "намеренное повреждение", "outside_term": "событие вне срока действия",
}
PRODUCTS = {"delivery": "защита доставки", "warranty": "продлённая гарантия",
            "accidental": "защита от случайных повреждений", "other": "другая программа"}
UNKNOWN = "Нет подтверждённых данных."


def usable(program: Program | None) -> bool:
    if not program or not program.reviewed or program.conflict or not program.clauses:
        return False
    ids, scopes = set(), set()
    for c in program.clauses:
        key = (c.document_id, c.clause_id)
        scope = c.event or c.kind
        if ((c.program, c.version) != (program.name, program.version)
                or key in ids or scope in scopes):
            return False
        ids.add(key)
        scopes.add(scope)
    return True


def checked_context(data: LabContext) -> LabContext:
    other = data.alternative
    if not usable(other) or (data.request.store_insurance_name and
                             data.request.store_insurance_name != other.name):
        data = data.model_copy(update={"alternative": None})
    if not usable(data.program):
        return data.model_copy(update={"program": None, "deductible_rub": None})
    if not any(c.kind == "franchise" for c in data.program.clauses):
        data = data.model_copy(update={"deductible_rub": None})
    return data


def comparison(data: LabContext) -> Comparison:
    sber, store = data.sber_price, data.request.store_insurance_price
    delta = None if store is None or sber is None else float(Decimal(str(store)) - Decimal(str(sber)))
    parts = ["Цена сама по себе не определяет выгоду."]
    if delta is None:
        parts.append("Для разницы нужны обе цены.")
    if data.alternative and data.program:
        if data.program.product_type != data.alternative.product_type:
            parts.append(f"Разные продукты: {PRODUCTS[data.program.product_type]} и "
                         f"{PRODUCTS[data.alternative.product_type]}.")
        for p in (data.program, data.alternative):
            quotes = [c.quote for c in p.clauses if (
                p is data.alternative or c.kind != "coverage" or RISKS.get(c.event) in data.request.selected_risks
            )]
            parts.append(f"{p.name} ({p.version}): " + (" ".join(quotes) or UNKNOWN))
        parts.append("Сравнение ограничено приведёнными пунктами.")
    else:
        parts.append("Для сравнения условий нужны проверенные документы обеих программ.")
    return Comparison(sber_price=sber, store_price=store, savings=delta, summary=" ".join(parts))


def render(data: LabContext, finding: Finding | None = None, *, question: str = "",
           clause: Clause | None = None) -> LabResult:
    demo = "Демо. " if data.demo else ""
    terms = {c.kind: c for c in data.program.clauses if not c.event} if data.program else {}

    def text(key):
        return terms[key].quote if key in terms else UNKNOWN

    franchise = text("franchise")
    if data.deductible_rub is not None:
        franchise += f" По расчёту сервера ваша часть расходов по франшизе — {data.deductible_rub} ₽."
    pitfalls = Pitfalls(
        claim_advice="Заполните только известное: [дата и время], [что произошло и почему], "
                     "[повреждения], [какие документы и фото есть]. Если причина неизвестна, так и укажите.",
        activation_terms=text("activation"),
        franchise=franchise,
        total_loss_and_wear=(
            "Нужны диагностика и оценка ремонта. "
            f"Полная гибель: {text('total_loss')} Износ: {text('wear')} "
            f"Лимит: {text('limit')} Возмещение: {text('remedy')}"
        ),
    )
    if clause:
        covered = clause.kind == "coverage"
        verdict = "covered" if covered else "not_covered"
        title = "Риск предусмотрен" if covered else "Применяется исключение"
        explanation = (f"По описанию это {EVENTS[clause.event]}. "
                       + ("Правила включают этот риск при соблюдении условий договора."
                          if covered else "Для этой ситуации в правилах есть исключение."))
        reference = (f"{clause.program}, {clause.document_id}, ред. {clause.version}, "
                     f"п. {clause.clause_id} — «{clause.quote}»")
    else:
        title, verdict = "Нужны уточнения", "partial"
        explanation = f"Определить покрытие пока нельзя. {question}"
        reference = "Применимый пункт не подтверждён."
    return LabResult(
        verdict=verdict, verdict_title=title, human_explanation=demo + explanation,
        rule_reference=reference, pitfalls=pitfalls, comparison=comparison(data),
        status="assessed" if clause else "needs_information",
        missing_information=() if clause else (question,),
        citations=((clause,) if clause else ()) + tuple(terms.values()),
        alternative_citations=data.alternative.clauses if data.alternative else (),
        source="gigachat" if finding else "server", demo=data.demo,
    )


def validate_finding(data: LabContext, f: Finding) -> LabResult:
    text = data.request.user_situation
    if not f.excerpt.strip() or f.excerpt not in text:
        raise InvalidAgentOutput("invalid_event_excerpt")
    if f.verdict == "partial":
        if f.quote or f.document_id or f.clause_id:
            raise InvalidAgentOutput("unexpected_citation")
        return render(data, f, question="Уточните причину, дату и выбранные риски или запросите полный пункт правил.")
    clause = next((c for c in data.program.clauses
                   if (c.document_id, c.clause_id) == (f.document_id, f.clause_id)), None)
    if not clause or clause.quote != f.quote:
        raise InvalidAgentOutput("invalid_policy_quote")
    kind = "coverage" if f.verdict == "covered" else "exclusion"
    if clause.kind != kind or clause.event != f.event:
        raise InvalidAgentOutput("irrelevant_policy_clause")
    if f.event == "intent":
        supported = (explicit_intent(f.excerpt) and not outside_term(text)
                     and re.search(r"\b(?:разб|урон|слом|повре|зал[ьи]|утоп|испор)", f.excerpt, re.I))
    elif f.event == "outside_term":
        supported = outside_term(f.excerpt) and not explicit_intent(text) and signals(text)
    else:
        supported = (not explicit_intent(text) and not outside_term(text)
                     and signals(text) == {f.event} and signals(f.excerpt) == {f.event})
    if not supported or needs_review(text) or imposed_decision(text):
        return render(data, f, question="Уточните обстоятельства и срок действия. Требуется дополнительная проверка.")
    if kind == "coverage" and RISKS.get(f.event) not in data.request.selected_risks:
        return render(data, f, question="Проверьте выбранные риски и условия программы.")
    return render(data, f, clause=clause)


class State(TypedDict, total=False):
    data: LabContext
    raw: str
    result: LabResult


class FutureLab:
    def __init__(self, model: GigaChatClient):
        self.model = model
        graph = StateGraph(State)
        graph.add_node("analyze", self.analyze)
        graph.add_node("validate", self.validate)
        graph.add_edge(START, "analyze")
        graph.add_edge("analyze", "validate")
        graph.add_edge("validate", END)
        self.graph = graph.compile()

    async def run(self, data: LabContext) -> LabResult:
        data = checked_context(data)
        if not data.program:
            return render(data, question="Нужны согласованные пункты выбранной программы одной редакции.")
        state = await self.graph.ainvoke({"data": data})
        return state["result"]

    async def analyze(self, state: State):
        schema = Finding.model_json_schema()
        # A clearly stated time exclusion takes precedence over the physical cause.
        if outside_term(state["data"].request.user_situation):
            schema["properties"]["event"]["enum"] = ["outside_term", "unknown"]
        raw = await self.model.complete(
            LAB_PROMPT, state["data"].model_dump_json(), schema, max_tokens=900,
        )
        return {"raw": raw}

    @staticmethod
    def validate(state: State):
        return {"result": validate_finding(state["data"], parse_draft(state["raw"], Finding))}
