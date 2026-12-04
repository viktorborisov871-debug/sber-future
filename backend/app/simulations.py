from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Event = Literal["drop", "water", "lost", "theft", "wear"]
Decision = Literal["covered", "excluded", "limit_exhausted", "outside_term", "within_deductible"]
COVERED_EVENTS = ("drop", "water")
EXCLUDED_EVENTS = ("lost", "theft", "wear")
COVERAGE_TEXT = "Падение и попадание жидкости покрываются в пределах остатка лимита после вычета безусловной франшизы."
EXCLUSION_TEXT = "Потеря, кража и износ не покрываются."
DEMO_RULES = {
    "covered": ("§ 1", COVERAGE_TEXT),
    "excluded": ("§ 2", EXCLUSION_TEXT),
    "limit_exhausted": ("§ 3", "При исчерпанном лимите выплата не начисляется."),
    "outside_term": ("§ 4", "Событие покрывается только в срок действия полиса включительно."),
    "within_deductible": ("§ 5", "Ущерб в пределах безусловной франшизы не возмещается."),
}


class SimulationTerms(BaseModel):
    model_config = ConfigDict(frozen=True)

    remaining_limit: int | None = Field(default=None, ge=0, le=10_000_000, strict=True)
    deductible: int = Field(default=0, ge=0, le=10_000_000, strict=True)
    policy_start: date | None = Field(default=None, strict=False)
    policy_end: date | None = Field(default=None, strict=False)
    event_date: date | None = Field(default=None, strict=False)

    @model_validator(mode="after")
    def validate_dates(self):
        dates = (self.policy_start, self.policy_end, self.event_date)
        if any(value is None for value in dates) and any(value is not None for value in dates):
            raise ValueError("Укажите начало и конец полиса и дату события")
        if self.policy_start and self.policy_end and self.policy_start > self.policy_end:
            raise ValueError("Дата окончания полиса предшествует началу")
        return self

    def validate_amounts(self, value: int) -> None:
        if self.remaining_limit is not None and self.remaining_limit > value:
            raise ValueError("Остаток лимита не может превышать стоимость вещи")
        if self.deductible > value:
            raise ValueError("Франшиза не может превышать стоимость вещи")


class SimulationInput(SimulationTerms):
    value: int = Field(ge=1, le=10_000_000, strict=True)
    damage: int = Field(ge=1, le=10_000_000, strict=True)
    event: Event

    @model_validator(mode="after")
    def validate_limit(self):
        self.validate_amounts(self.value)
        return self

    @property
    def effective_limit(self) -> int:
        return self.value if self.remaining_limit is None else self.remaining_limit


class Simulation(BaseModel):
    premium: int
    payout: int
    without_policy: int
    with_policy: int
    rule: str
    effective_limit: int
    decision: Decision


def demo_premium(value: int) -> int:
    return (value * 5 + 50) // 100


def eligibility(data: SimulationInput) -> Decision:
    if data.policy_start and data.policy_end and data.event_date and not (
        data.policy_start <= data.event_date <= data.policy_end
    ):
        return "outside_term"
    if data.event not in COVERED_EVENTS:
        return "excluded"
    if data.effective_limit == 0:
        return "limit_exhausted"
    if data.damage <= data.deductible:
        return "within_deductible"
    return "covered"


def simulate(data: SimulationInput) -> Simulation:
    premium = demo_premium(data.value)
    decision = eligibility(data)
    payout = min(data.damage - data.deductible, data.effective_limit) if decision == "covered" else 0
    clause_id, quote = DEMO_RULES[decision]
    return Simulation(
        premium=premium,
        payout=payout,
        without_policy=data.damage,
        with_policy=data.damage - payout + premium,
        rule=f"Демо-условия {clause_id}. {quote}",
        effective_limit=data.effective_limit,
        decision=decision,
    )
