from typing import Literal

from pydantic import BaseModel, Field

Event = Literal["drop", "water", "lost", "theft", "wear"]
COVERED_EVENTS = ("drop", "water")
EXCLUDED_EVENTS = ("lost", "theft", "wear")
COVERAGE_TEXT = "Падение и попадание жидкости покрываются в пределах стоимости вещи."
EXCLUSION_TEXT = "Потеря, кража и износ не покрываются."


class SimulationInput(BaseModel):
    value: int = Field(ge=1, le=10_000_000, strict=True)
    damage: int = Field(ge=1, le=10_000_000, strict=True)
    event: Event


class Simulation(BaseModel):
    premium: int
    payout: int
    without_policy: int
    with_policy: int
    rule: str


def demo_premium(value: int) -> int:
    return (value * 5 + 50) // 100


def simulate(data: SimulationInput) -> Simulation:
    premium = demo_premium(data.value)
    covered = data.event in COVERED_EVENTS
    payout = min(data.damage, data.value) if covered else 0
    rule = (
        f"Демо-условия § 1. {COVERAGE_TEXT}"
        if covered
        else f"Демо-условия § 2. {EXCLUSION_TEXT}"
    )
    return Simulation(
        premium=premium,
        payout=payout,
        without_policy=data.damage,
        with_policy=data.damage - payout + premium,
        rule=rule,
    )
