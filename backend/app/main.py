from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel, Field, model_validator

app = FastAPI(title="Sber Future API", version="0.1.0")


class SimulationInput(BaseModel):
    value: int = Field(ge=1, le=10_000_000, strict=True)
    damage: int = Field(ge=1, le=10_000_000, strict=True)
    event: Literal["drop", "water", "lost", "theft", "wear"]

    remaining_limit: int | None = Field(default=None, ge=0, le=10_000_000, strict=True)

    @model_validator(mode="after")
    def validate_limit(self):
        if self.remaining_limit is not None and self.remaining_limit > self.value:
            raise ValueError("Остаток лимита не может превышать стоимость вещи")
        return self


class Simulation(BaseModel):
    premium: int
    payout: int
    without_policy: int
    with_policy: int
    rule: str
    effective_limit: int
    decision: Literal["covered", "excluded", "limit_exhausted"]


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/simulations")
def simulate(data: SimulationInput) -> Simulation:
    premium = (data.value * 5 + 50) // 100
    limit = data.value if data.remaining_limit is None else data.remaining_limit
    if data.event not in {"drop", "water"}:
        decision = "excluded"
        payout = 0
        rule = "Демо-условия § 2. Потеря, кража и износ не покрываются."
    elif limit == 0:
        decision = "limit_exhausted"
        payout = 0
        rule = "Демо-условия § 3. При исчерпанном лимите выплата не начисляется."
    else:
        decision = "covered"
        payout = min(data.damage, limit)
        rule = "Демо-условия § 1. Падение и попадание жидкости покрываются в пределах остатка лимита."
    return Simulation(
        premium=premium,
        payout=payout,
        without_policy=data.damage,
        with_policy=data.damage - payout + premium,
        rule=rule,
        effective_limit=limit,
        decision=decision,
    )
