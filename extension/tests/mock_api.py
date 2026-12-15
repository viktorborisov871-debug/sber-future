"""Standalone Future Lab v4 fixture for extension smoke tests."""

import logging
from typing import Annotated, Literal

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

Risk = Literal["damage", "liquid", "voltage"]
Price = Annotated[float, Field(ge=0, le=10_000_000, multiple_of=0.01)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
RATES = {"damage": 0.03, "liquid": 0.025, "voltage": 0.015}
log = logging.getLogger("uvicorn.error")
app = FastAPI(title="Future Lab v4 — тестовая заглушка расширения")


class QuoteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_price: Annotated[Price, Field(gt=0)]
    selected_risks: Annotated[list[Risk], Field(min_length=1, max_length=3)]

    @field_validator("selected_risks")
    @classmethod
    def unique_risks(cls, risks: list[Risk]) -> list[Risk]:
        if len(set(risks)) != len(risks):
            raise ValueError("Duplicate risks")
        return risks


class AnalyzeRequest(QuoteRequest):
    store: Literal["ozon", "dns"]
    product_name: Name
    store_insurance_price: Price | None = None
    category: Name | None = None
    store_insurance_name: Name | None = None
    user_situation: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


@app.post("/api/policy/calculate")
def calculate(request: QuoteRequest) -> dict:
    base = round(request.product_price * 0.07)
    price = round(request.product_price * sum(RATES[risk] for risk in request.selected_risks))
    return {"sber_price": price, "base_price": base, "discount_amount": base - price}


@app.post("/api/future-lab/analyze")
def analyze(request: AnalyzeRequest) -> dict:
    log.info("Future Lab fixture: store=%s, insurance_price_present=%s", request.store,
             request.store_insurance_price is not None)
    price = calculate(request)["sber_price"]
    store_price = request.store_insurance_price
    return {
        "verdict": "partial",
        "verdict_title": f"Ответ FastAPI Mock · {request.store.upper()}",
        "human_explanation": "Проверочная заглушка получила параметры карточки и ситуацию.",
        "rule_reference": "Учебная заглушка без страховых правил",
        "pitfalls": {
            "claim_advice": "Укажите дату и обстоятельства события.",
            "activation_terms": "Не проверяется заглушкой.",
            "franchise": "Не проверяется заглушкой.",
            "total_loss_and_wear": "Не проверяется заглушкой.",
        },
        "comparison": {
            "sber_price": price,
            "store_price": store_price,
            "savings": None if store_price is None else round(store_price - price, 2),
            "summary": "Данные для проверки интерфейса.",
        },
    }
