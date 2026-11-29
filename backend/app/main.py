from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="Sber Future API", version="0.1.0")


class SimulationInput(BaseModel):
    value: int = Field(ge=1, le=10_000_000, strict=True)
    damage: int = Field(ge=1, le=10_000_000, strict=True)
    event: Literal["drop", "water", "lost", "theft", "wear"]


class Simulation(BaseModel):
    premium: int
    payout: int
    without_policy: int
    with_policy: int
    rule: str


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/simulations")
def simulate(data: SimulationInput) -> Simulation:
    premium = (data.value * 5 + 50) // 100
    covered = data.event in {"drop", "water"}
    payout = min(data.damage, data.value) if covered else 0
    rule = (
        "Демо-условия § 1. Падение и попадание жидкости покрываются в пределах стоимости вещи."
        if covered
        else "Демо-условия § 2. Потеря, кража и износ не покрываются."
    )
    return Simulation(
        premium=premium,
        payout=payout,
        without_policy=data.damage,
        with_policy=data.damage - payout + premium,
        rule=rule,
    )
