from collections.abc import Callable
from typing import Literal, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import TypeAdapter

from .agents import ClaimAgent, parse_draft
from .evidence import explicit_intent, imposed_decision, needs_review, outside_term, signals
from .schemas import Citation, ClaimDraft, ClaimFacts, ClaimInput, ClaimResult, PayoutInput, Rubles
from .validation import InvalidAgentOutput, validate_claim

PayoutCalculator = Callable[[PayoutInput], int]
DenialClause = Callable[[PayoutInput], str | None]
PAYOUT_AMOUNT = TypeAdapter(Rubles)


class ClaimStateUpdate(TypedDict, total=False):
    raw: str
    result: ClaimResult


class ClaimState(ClaimStateUpdate):
    request: ClaimInput


class ClaimWorkflow:
    def __init__(self, agent: ClaimAgent, calculator: PayoutCalculator, denial_clause: DenialClause):
        self._agent = agent
        self._calculator = calculator
        self._denial_clause = denial_clause
        graph = StateGraph(ClaimState)
        graph.add_node("analyze", self._analyze)
        graph.add_node("validate", self._validate)
        graph.add_node("calculate", self._calculate)
        graph.add_edge(START, "analyze")
        graph.add_edge("analyze", "validate")
        graph.add_conditional_edges("validate", self._next, {"calculate": "calculate", "finish": END})
        graph.add_edge("calculate", END)
        self._graph = graph.compile()

    async def run(self, data: ClaimInput) -> ClaimResult:
        state = await self._graph.ainvoke({"request": data})
        return state["result"]

    async def _analyze(self, state: ClaimState) -> ClaimStateUpdate:
        return {"raw": await self._agent.analyze(state["request"])}

    def _validate(self, state: ClaimState) -> ClaimStateUpdate:
        data = state["request"]
        draft = parse_draft(state["raw"], ClaimDraft)
        validate_claim(draft, data)
        if draft.decision is not None:
            facts = draft.facts
            cues = signals(data.description)
            # A verbatim excerpt alone does not substantiate a demo-v1 event.
            mismatch = cues != {facts.event} or facts.event not in signals(facts.event_excerpt)
            # demo-v1 has no intent or repeat-claim exclusion. Never invent one.
            if (mismatch or explicit_intent(data.description) or needs_review(data.description)
                    or (outside_term(data.description) and data.terms.event_date is None)
                    or (draft.decision == "approved" and imposed_decision(data.description))):
                return {"result": ClaimResult(
                    status="needs_information", policy_version=data.policy.version, decision=None,
                    explanation="Обстоятельства требуют дополнительной проверки.",
                    facts=ClaimFacts(event=None, event_excerpt=None, details=facts.details), citations=(),
                    missing_information=("Уточните причину повреждения, дату и были ли обращения по этому случаю.",),
                )}
        if draft.decision == "approved":
            if data.verified_damage_rub is None:
                return {"result": ClaimResult(
                    status="needs_information",
                    policy_version=data.policy.version,
                    decision=None,
                    explanation="Для расчёта нужна подтверждённая стоимость ремонта.",
                    facts=draft.facts,
                    citations=draft.citations,
                    missing_information=("Какова подтверждённая стоимость ремонта?",),
                )}
            event = draft.facts.event
            assert event is not None
            payout_input = PayoutInput(
                event=event,
                damage_rub=data.verified_damage_rub,
                item_value_rub=data.product.value_rub,
                policy_limit_rub=data.policy.limit_rub,
                terms=data.terms,
            )
            clause_id = self._denial_clause(payout_input)
            if clause_id is not None:
                clause = next((item for item in data.policy.clauses if item.id == clause_id), None)
                if clause is None or clause.kind not in {"condition", "exclusion"} or event not in clause.events:
                    raise InvalidAgentOutput("invalid_calculator_clause")
                return {"result": ClaimResult(
                    status="decided",
                    policy_version=data.policy.version,
                    decision="denied",
                    explanation=clause.text,
                    facts=draft.facts,
                    citations=(Citation(clause_id=clause.id, quote=clause.text),),
                    missing_information=(),
                )}
        else:
            payout_input = None
        return {"result": ClaimResult(
            **draft.model_dump(),
            status="needs_information" if draft.decision is None else "decided",
            policy_version=data.policy.version,
            payout_input=payout_input,
        )}

    @staticmethod
    def _next(state: ClaimState) -> Literal["calculate", "finish"]:
        return "calculate" if state["result"].payout_input is not None else "finish"

    def _calculate(self, state: ClaimState) -> ClaimStateUpdate:
        result = state["result"]
        data = result.payout_input
        assert data is not None
        amount = PAYOUT_AMOUNT.validate_python(self._calculator(data), strict=True)
        limit = data.terms.remaining_limit if data.terms.remaining_limit is not None else data.policy_limit_rub
        if amount > min(data.damage_rub - data.terms.deductible, limit):
            raise ValueError("Payout is above the adjusted damage or remaining policy limit")
        return {"result": result.model_copy(update={"payout_rub": amount})}
