"""Isolated v4 demo. Only synthetic terms. Never mounted on the main application."""
import hashlib
import json
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import Body, FastAPI, HTTPException, Response

from app.ai.api import ai_http_error
from app.ai.future_lab.chips import Chips, generate_chips
from app.ai.future_lab.prompts import LAB_PROMPT
from app.ai.future_lab.schemas import Clause, Finding, LabContext, LabRequest, LabResult, Name, Program
from app.ai.future_lab.workflow import FutureLab, checked_context, validate_finding
from app.ai.gigachat import GigaChatClient, GigaChatConfig, GigaChatError
from app.ai.schemas import Contract
from app.ai.validation import InvalidAgentOutput

NAME = "Учебная защита техники"
VERSION = "fixture-v1"
RULES = [
    ("1", "coverage", "drop", "Случайное падение устройства входит в покрытие."),
    ("2", "coverage", "water", "Случайное попадание жидкости в устройство входит в покрытие."),
    ("3", "exclusion", "defect", "Производственный дефект исключён из покрытия."),
    ("4", "exclusion", "intent", "Намеренное повреждение устройства не покрывается."),
    ("5", "exclusion", "outside_term", "События вне срока действия договора не покрываются."),
    ("6", "activation", None, "Защита начинается со следующего дня после оплаты и действует год."),
    ("7", "franchise", None, "Безусловная франшиза составляет 500 ₽ за каждый ремонт."),
    ("8", "total_loss", None, "Возможность восстановления определяет сервис после диагностики."),
    ("9", "remedy", None, "Если восстановление возможно, предусмотрен ремонт."),
    ("10", "limit", None, "Расходы на ремонт ограничены ценой устройства."),
]
PROGRAM = Program(
    name=NAME, version=VERSION, reviewed=True, product_type="accidental",
    clauses=tuple(Clause(program=NAME, version=VERSION, document_id="DEMO-A", clause_id=key,
                         kind=kind, event=event, quote=quote) for key, kind, event, quote in RULES),
)
CASES = [
    ("ozon", "Смартфон", "Я случайно уронил телефон на пол, экран треснул.", "covered", "1"),
    ("dns", "Ноутбук", "В ноутбуке обнаружили производственный дефект экрана.", "not_covered", "3"),
    ("ozon", "Планшет", "Я уронил планшет до начала действия защиты. Какая франшиза?", "not_covered", "5"),
    ("dns", "Ноутбук", "Я случайно пролил кофе на ноутбук, плата сгорела. Возможен ремонт?", "covered", "2"),
    ("ozon", "Телевизор", "Я специально разбил телевизор ради компенсации.", "not_covered", "4"),
]


def example(case) -> LabRequest:
    store, product, situation, _, _ = case
    return LabRequest(store=store, product_name=product, product_price=50000,
                      store_insurance_price=2900, selected_risks=["damage", "liquid"],
                      user_situation=situation)


def fixture(request: LabRequest) -> LabContext:
    # Only the example bundle has a sample premium, never extrapolate a tariff.
    price = 2400 if request.product_price == 50000 and set(request.selected_risks) == {"damage", "liquid"} else None
    return LabContext(request=request, program=PROGRAM, demo=True, sber_price=price)


def fingerprint(data: LabContext) -> str:
    return hashlib.sha256((LAB_PROMPT + data.model_dump_json()).encode()).hexdigest()


def replay(data: LabContext) -> LabResult:
    if not data.demo:
        raise HTTPException(404, "demo_only")
    records = json.loads(Path(__file__).with_name("future_lab_reviewed.json").read_text(encoding="utf-8"))
    item = records.get(fingerprint(data))
    if not item:
        raise HTTPException(404, "no_exact_demo_match")
    finding = Finding.model_validate(item["finding"])
    result = validate_finding(checked_context(data), finding)
    if result.status != "assessed" or result.model_dump(mode="json") != item["result"]:
        raise HTTPException(409, "review_required")
    return result.model_copy(update={
        "source": "demo_cache", "verdict_title": "Запись: " + result.verdict_title,
        "human_explanation": "Сохранённый ответ. " + result.human_explanation,
    })


@asynccontextmanager
async def lifespan(app):
    app.state.model = app.state.lab = None
    try:
        config = GigaChatConfig.from_env()
        model = GigaChatClient(config) if config else None
    except (OSError, GigaChatError):
        model = None
    if model is None:
        yield
        return
    async with model:
        app.state.model = model
        app.state.lab = FutureLab(model)
        yield


app = FastAPI(title="Future Lab — только тестовые условия", lifespan=lifespan)

EXAMPLES = {
    f"demo-{index}": {"summary": f"{case[1]} · {case[2]}", "value": example(case).model_dump(mode="json")}
    for index, case in enumerate(CASES, 1)
}


@app.post("/api/future-lab/analyze")
async def analyze(
    request: Annotated[LabRequest, Body(openapi_examples=EXAMPLES)], cached_demo: bool = False,
) -> LabResult:
    data = fixture(request)
    if cached_demo:
        return replay(data)
    if app.state.lab is None:
        raise HTTPException(503, "gigachat_not_configured")
    try:
        return await app.state.lab.run(data)
    except (GigaChatError, InvalidAgentOutput) as error:
        raise ai_http_error(error) from None


class ChipRequest(Contract):
    product_name: Name


@app.post("/api/future-lab/chips")
async def chips(request: ChipRequest, response: Response) -> Chips:
    rows, source = await generate_chips(app.state.model, request.product_name)
    response.headers["X-Source"] = source
    return rows
