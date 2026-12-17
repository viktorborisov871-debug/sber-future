"""Isolated test stand. Server-owned synthetic fixtures, no customer policies."""
import hashlib
import json
from datetime import datetime
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Body, FastAPI, HTTPException, Response
from pydantic import Field

from app.ai import emergency as sos
from app.ai.api import ai_http_error
from app.ai.future_lab import v5
from app.ai.future_lab.schemas import LabRequest, Program
from app.ai.gigachat import GigaChatConfig, GigaChatError
from app.ai.validation import InvalidAgentOutput
from future_lab_demo import PROGRAM, lifespan

app = FastAPI(title="Future Lab v5 · учебный стенд", lifespan=lifespan)
EXAMPLES = [
    dict(store="ozon", product_name="Ноутбук ASUS", product_price=85000,
         user_lifestyle="Ношу каждый день", user_situation="Пролью кофе"),
    dict(store="dns", product_name="Смартфон", product_price=50000,
         user_lifestyle="Есть дети/животные", user_situation="Я случайно уронил телефон, экран треснул"),
    dict(store="dns", product_name="Монитор", product_price=18000,
         user_lifestyle="Стоит стационарно, без детей и животных", user_situation="Случайно уроню монитор"),
]
EMERGENCY = dict(product_name="Ноутбук ASUS", policy_number="SBER-2026-8841",
                 incident_description="Только что пролил чай на клавиатуру")
ARCHIVE_TIME = "2026-12-16T17:22+05:00"
LIFE = {"daily": "Ношу каждый день", "family": "Есть дети/животные", "stationary": "Стоит стационарно"}


class Widget(LabRequest):
    user_lifestyle: Annotated[list[Literal["daily", "family", "stationary"]], Field(min_length=1, max_length=2)] | None = None


def fixture(req: v5.AnalyzeRequest | Widget):
    if isinstance(req, Widget):
        request = LabRequest(**req.model_dump(exclude={"user_lifestyle"}))
        life = ", ".join(LIFE[x] for x in req.user_lifestyle or []) or "Не указано"
    else:
        request = LabRequest(**req.model_dump(exclude={"user_lifestyle"}), selected_risks=["damage", "liquid"])
        life = req.user_lifestyle
    price, other = None, None
    if req.model_dump() in EXAMPLES[:2]:
        laptop = req.store == "ozon"
        price, store = (5950, 9350) if laptop else (2400, 2900)
        request = request.model_copy(update={"store_insurance_price": store})
        name = "Учебная защита доставки" if laptop else "Учебная продлённая гарантия"
        clause = PROGRAM.clauses[2].model_copy(update=dict(program=name, document_id="DEMO-B",
            kind="coverage", event="defect", quote="Производственный дефект покрывается."))
        if laptop:
            clause = clause.model_copy(update=dict(kind="activation", event=None, quote="Действует до вручения."))
        other = Program(name=name, version="fixture-v1", product_type="delivery" if laptop else "warranty",
                        reviewed=True, clauses=(clause,))
    return v5.Context(request=request, lifestyle=life, demo=True, program=PROGRAM,
                      alternative=other, sber_price=price)


def key(data, model):
    prompt = sos.PROMPT if isinstance(data, sos.EmergencyRequest) else v5.PROMPT
    parts = [type(data).__name__, prompt, v5.SETTINGS, model, data.model_dump(mode="json")]
    if isinstance(data, sos.EmergencyRequest):
        parts.append("archive-" + ARCHIVE_TIME)
    return hashlib.sha256(json.dumps(parts, sort_keys=True).encode()).hexdigest()


def replay(data, response):
    config = GigaChatConfig.from_env()
    model = config.model if config else "GigaChat-2-Max"
    rows = json.loads(Path(__file__).with_name("reviewed_v5.json").read_text(encoding="utf-8"))
    item = rows.get(key(data, model))
    if not item:
        raise HTTPException(404, "no_exact_demo_match")
    response.headers["X-Source"] = "demo_cache"
    if isinstance(data, sos.EmergencyRequest):
        if data.model_dump() != EMERGENCY:
            raise HTTPException(404, "synthetic_example_only")
        result = sos.Help.model_validate_json(json.dumps(item))
        # Verify the reviewed synthetic draft before hiding its historical timestamp.
        recorded_at = datetime.fromisoformat(ARCHIVE_TIME)
        expected = sos.format_help(data, sos.Incident(kind="liquid", excerpt="пролил чай"), recorded_at)
        if result != expected:
            raise HTTPException(409, "review_required")
        draft = result.ready_claim_text.replace(recorded_at.strftime("%d.%m.%Y %H:%M %z"), "[дата и время]")
        return result.model_copy(update={"calm_header": "Учебная запись. " + result.calm_header,
                                         "ready_claim_text": "Архивный пример, не отправлять. " + draft})
    result = v5.Analysis.model_validate(item)
    return result.model_copy(update={"verdict_title": "Учебная запись. " + result.verdict_title})


async def execute(data, response, cached_demo, server=app):
    response.headers["Cache-Control"] = "no-store"
    if cached_demo:
        return replay(data, response)
    model = server.state.model
    if model is None:
        raise HTTPException(503, "gigachat_not_configured")
    try:
        response.headers["X-Source"] = "gigachat"
        if isinstance(data, sos.EmergencyRequest):
            return await sos.emergency_help(model, data)
        return await v5.ScoredLab(model).run(data)
    except (InvalidAgentOutput, GigaChatError) as error:
        raise ai_http_error(error) from None


@app.post("/api/future-lab/analyze")
async def analyze(req: Annotated[v5.AnalyzeRequest, Body(openapi_examples={
        str(i): {"value": e} for i, e in enumerate(EXAMPLES, 1)})],
        response: Response, cached_demo: bool = False) -> v5.Analysis:
    return await execute(fixture(req), response, cached_demo)


@app.post("/api/emergency/help")
async def emergency(req: Annotated[sos.EmergencyRequest, Body(openapi_examples={"tea": {"value": EMERGENCY}})],
                    response: Response, cached_demo: bool = False) -> sos.Help:
    return await execute(req, response, cached_demo)


# Separate opt-in adapter for the extension's proposed array format.
widget_app = FastAPI(title="Учебный адаптер расширения", lifespan=lifespan)


@widget_app.post("/api/future-lab/analyze")
async def widget(req: Widget, response: Response) -> v5.Analysis:
    return await execute(fixture(req), response, False, widget_app)


@widget_app.post("/api/emergency/help")
async def widget_help(req: sos.EmergencyRequest, response: Response) -> sos.Help:
    return await execute(req, response, False, widget_app)
