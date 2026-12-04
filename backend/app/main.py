
from contextlib import asynccontextmanager
from datetime import date
from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel, Field, model_validator

from app import models
from app.config import APP_TITLE, APP_VERSION
from app.database import create_tables
from app.routers import (
    products,
    purchases,
    policies,
    claims,
)


class SimulationInput(BaseModel):
    value: int = Field(ge=1, le=10_000_000, strict=True)
    damage: int = Field(ge=1, le=10_000_000, strict=True)
    event: Literal["drop", "water", "lost", "theft", "wear"]

    remaining_limit: int | None = Field(
        default=None,
        ge=0,
        le=10_000_000,
        strict=True,
    )

    deductible: int = Field(
        default=0,
        ge=0,
        le=10_000_000,
        strict=True,
    )

    policy_start: date | None = None
    policy_end: date | None = None
    event_date: date | None = None

    @model_validator(mode="after")
    def validate_limit(self):
        if (
            self.remaining_limit is not None
            and self.remaining_limit > self.value
        ):
            raise ValueError(
                "Остаток лимита не может превышать стоимость вещи"
            )

        if self.deductible > self.value:
            raise ValueError(
                "Франшиза не может превышать стоимость вещи"
            )

        dates = (
            self.policy_start,
            self.policy_end,
            self.event_date,
        )

        if (
            any(value is None for value in dates)
            and any(value is not None for value in dates)
        ):
            raise ValueError(
                "Укажите начало и конец полиса и дату события"
            )

        if (
            self.policy_start
            and self.policy_end
            and self.policy_start > self.policy_end
        ):
            raise ValueError(
                "Дата окончания полиса предшествует началу"
            )

        return self


class Simulation(BaseModel):
    premium: int
    payout: int
    without_policy: int
    with_policy: int
    rule: str
    effective_limit: int

    decision: Literal[
        "covered",
        "excluded",
        "limit_exhausted",
        "outside_term",
        "within_deductible",
    ]


@asynccontextmanager
async def lifespan(app: FastAPI):
    create_tables()
    yield


app = FastAPI(
    title=APP_TITLE,
    version=APP_VERSION,
    description="Backend for Sber Future insurance project",
    lifespan=lifespan,
    telemetry={
        "tracing": False,
        "metrics": False,
        "logs": False,
    },
)


# Database API routers

app.include_router(products.router)
app.include_router(purchases.router)
app.include_router(policies.router)
app.include_router(claims.router)


# Existing API endpoints


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/simulations", response_model=Simulation)
def simulate(data: SimulationInput) -> Simulation:
    premium = (data.value * 5 + 50) // 100

    limit = (
        data.value
        if data.remaining_limit is None
        else data.remaining_limit
    )

    if (
        data.policy_start
        and data.policy_end
        and data.event_date
        and not (
            data.policy_start
            <= data.event_date
            <= data.policy_end
        )
    ):
        decision = "outside_term"
        payout = 0
        rule = (
            "Демо-условия § 4. "
            "Событие покрывается только в срок действия полиса включительно."
        )

    elif data.event not in {"drop", "water"}:
        decision = "excluded"
        payout = 0
        rule = (
            "Демо-условия § 2. "
            "Потеря, кража и износ не покрываются."
        )

    elif limit == 0:
        decision = "limit_exhausted"
        payout = 0
        rule = (
            "Демо-условия § 3. "
            "При исчерпанном лимите выплата не начисляется."
        )

    elif data.damage <= data.deductible:
        decision = "within_deductible"
        payout = 0
        rule = (
            "Демо-условия § 5. "
            "Ущерб в пределах безусловной франшизы не возмещается."
        )

    else:
        decision = "covered"
        payout = min(
            data.damage - data.deductible,
            limit,
        )
        rule = (
            "Демо-условия § 1. "
            "Падение и попадание жидкости покрываются "
            "в пределах остатка лимита после вычета "
            "безусловной франшизы."
        )

    return Simulation(
        premium=premium,
        payout=payout,
        without_policy=data.damage,
        with_policy=data.damage - payout + premium,
        rule=rule,
        effective_limit=limit,
        decision=decision,
    )
