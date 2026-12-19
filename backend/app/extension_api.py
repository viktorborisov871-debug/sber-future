import json
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from html import escape
from typing import Annotated, Literal
from uuid import UUID, uuid4

import pymupdf
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import Field, model_validator

from . import claims, extension_store
from .ai import emergency
from .ai.future_lab import v5
from .ai.future_lab.demo_terms import PROGRAM as DEMO_PROGRAM
from .ai.future_lab.schemas import LabRequest, Name, Price, Risk
from .ai.gigachat import GigaChatError, GigaChatUnavailable
from .ai.schemas import Contract, Label
from .ai.validation import InvalidAgentOutput

router = APIRouter(prefix="/api", tags=["Sber Future extension · demo"])
Store = Literal["ozon", "dns"]
Lifestyle = Literal["daily", "family", "stationary"]
Life = Annotated[list[Lifestyle], Field(min_length=1, max_length=2)]
RiskList = Annotated[list[Risk], Field(min_length=1, max_length=3)]
CheckoutId = Annotated[UUID, Field(strict=False)]
RISK_LABELS = {"damage": "Случайное повреждение", "liquid": "Попадание жидкости",
               "voltage": "Перепад напряжения"}
RATES = {"damage": 3, "liquid": Decimal("2.5"), "voltage": Decimal("1.5")}
LIFESTYLES = {"daily": "Ношу каждый день", "family": "Есть дети/животные",
              "stationary": "Стоит стационарно, без детей и животных"}


def ai_http_error(error: Exception) -> HTTPException:
    if isinstance(error, GigaChatUnavailable):
        return HTTPException(503, detail={"code": "gigachat_unavailable", "reason": str(error)})
    if isinstance(error, GigaChatError):
        return HTTPException(502, detail={"code": "gigachat_error", "reason": str(error)})
    return HTTPException(502, detail={"code": "invalid_ai_response", "reason": str(error)})


class Quote(Contract):
    product_price: Annotated[Price, Field(gt=0)]
    selected_risks: RiskList

    @model_validator(mode="after")
    def distinct_risks(self):
        if len(set(self.selected_risks)) != len(self.selected_risks):
            raise ValueError("Риски должны быть уникальны")
        return self


class WidgetRequest(LabRequest):
    user_lifestyle: Life | Name | None = None
    selected_risks: RiskList = Field(default_factory=lambda: list(RATES))

    @model_validator(mode="after")
    def distinct_lifestyle(self):
        choices = self.user_lifestyle
        if isinstance(choices, list) and len(choices) != len(set(choices)):
            raise ValueError("Характеристики должны быть уникальны")
        return self


class Checkout(Contract):
    checkout_id: CheckoutId


class Issue(Quote):
    user_name: Label
    product_name: Name
    policy_price: Price
    instant_activation: bool = False
    checkout_id: CheckoutId = Field(default_factory=uuid4)
    inspection_id: CheckoutId | None = None
    store: Store | None = None
    selected_risks: RiskList = Field(default_factory=lambda: list(RATES))


def premium(price, rate):
    return int((Decimal(str(price)) * rate / 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


@router.post("/policy/calculate")
def calculate(data: Quote):
    base = premium(data.product_price, 7)
    price = premium(data.product_price, sum(RATES[risk] for risk in data.selected_risks))
    return {"sber_price": price, "base_price": base, "discount_amount": base - price}


def live_model(request):
    model = request.app.state.extension_model
    if model is None:
        raise HTTPException(503, "GigaChat не настроен на сервере. Для демонстрации можно выбрать Mock.")
    return model


@router.post("/future-lab/analyze")
async def analyze(data: WidgetRequest, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Source"] = "gigachat_demo_terms"
    choice = data.user_lifestyle
    if isinstance(choice, list):
        lifestyle = ", ".join(
            "Стоит стационарно" if chip == "stationary" and "family" in choice else LIFESTYLES[chip]
            for chip in choice
        )
    else:
        lifestyle = choice or "Не указано"
    context = v5.Context(
        request=LabRequest(**data.model_dump(exclude={"user_lifestyle"})),
        lifestyle=lifestyle, demo=True, program=DEMO_PROGRAM,
        sber_price=premium(data.product_price, sum(RATES[risk] for risk in data.selected_risks)),
    )
    try:
        return await v5.ScoredLab(live_model(request)).run(context)
    except (GigaChatError, InvalidAgentOutput) as error:
        raise ai_http_error(error) from None


@router.post("/emergency/help")
async def help_at_incident(data: emergency.EmergencyRequest, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Source"] = "gigachat"
    try:
        return await emergency.emergency_help(live_model(request), data)
    except (GigaChatError, InvalidAgentOutput) as error:
        raise ai_http_error(error) from None


@router.post("/emergency/claims", response_model=claims.Receipt)
async def submit_claim(data: claims.Application, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    try:
        return await claims.submit(data, request.app.state.extension_model)
    except (GigaChatError, InvalidAgentOutput) as error:
        raise ai_http_error(error) from None


class PolicySearch(Contract):
    product_name: Name
    store: Store
    query: Annotated[str, Field(max_length=100)] = ""
    page: Annotated[int, Field(ge=1)] = 1


@router.post("/policy/search")
def search_policies(data: PolicySearch, response: Response):
    """Local demo database only. Never return the holder, checkout id or claim data."""
    response.headers["Cache-Control"] = "no-store"
    today = datetime.now(extension_store.DEMO_TZ).date().isoformat()
    words = data.query.casefold().split()
    items = []
    with extension_store.database() as db:
        for row in db.execute("SELECT checkout_id, policy FROM extension_policies ORDER BY rowid DESC"):
            p = json.loads(row["policy"])
            haystack = f'{p["product_name"]} {p["number"]} {p.get("store") or ""}'.casefold()
            if not all(word in haystack for word in words):
                continue
            current = p["product_name"] == data.product_name and p.get("store") in (None, data.store)
            status = "pending" if today < p["starts"] else "expired" if today >= p["ends"] else "active"
            balance = extension_store.remaining_limit(db, row["checkout_id"], p["product_price"])
            items.append(dict(number=p["number"], product_name=p["product_name"], store=p.get("store"),
                              remaining_limit=float(balance), limit=p["product_price"],
                              starts=p["starts"], ends=p["ends"], current=current, status=status))
    items.sort(key=lambda p: (not p["current"], not p["remaining_limit"], ("active", "pending", "expired").index(p["status"])))
    size = 3
    pages = max(1, (len(items) + size - 1) // size)
    page = min(data.page, pages)
    return {"items": items[(page - 1) * size:page * size], "page": page, "pages": pages, "total": len(items)}


@router.post("/policy/inspection")
def start_inspection(data: Checkout):
    return extension_store.begin_inspection(str(data.checkout_id))


def policy_pdf(policy):
    title = "Активировано СЕГОДНЯ" if policy["instant_activation"] else "Стандартная активация"
    labels = ", ".join(RISK_LABELS[risk] for risk in policy["selected_risks"])
    rows = [
        ("Номер", policy["number"]), ("Страхователь", policy["user_name"]),
        ("Устройство", policy["product_name"]), ("Стоимость устройства", f'{policy["product_price"]:,.2f} ₽'),
        ("Демо-премия", f'{policy["policy_price"]:,.2f} ₽'), ("Риски", labels),
        ("Срок действия", f'{policy["starts"]} — {policy["ends"]} (не включая)'),
    ]
    details = "".join(f"<p><b>{key}</b><br>{escape(value)}</p>" for key, value in rows)
    with pymupdf.open() as document:
        page = document.new_page()
        page.insert_htmlbox(
            page.rect + (46, 58, -46, -58),
            f"<h1>Sber Future</h1><h2>Учебный полис защиты техники</h2>"
            f"<div class='state'>{title}</div>{details}"
            "<p class='note'>Демонстрационный документ. Договор страхования и оплата отсутствуют.</p>",
            css="body { color:#142820; font:13pt sans-serif; } h1 { color:#08714b; font-size:30pt; }"
                "h2 { font-size:18pt; } .state { background:#e7f7ed; padding:11pt; font-weight:bold; }"
                ".note { color:#4d675c; font-size:10pt; }",
        )
        document.subset_fonts()
        return document.tobytes(garbage=3, deflate=True)


@router.post("/policy/issue", response_class=Response, responses={200: {"content": {"application/pdf": {}}}})
def issue_policy(data: Issue):
    if data.policy_price != calculate(data)["sber_price"]:
        raise HTTPException(409, "Тариф изменился. Пересчитайте стоимость перед оформлением.")
    policy = extension_store.issue(data)
    return Response(policy_pdf(policy), media_type="application/pdf", headers={
        "Cache-Control": "no-store",
        "Content-Disposition": f'attachment; filename="{policy["number"]}.pdf"',
        "X-Policy-Number": policy["number"],
        "X-Policy-Starts": policy["starts"],
    })
