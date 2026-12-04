import re
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from ..simulations import SimulationTerms

Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=3000)]
Excerpt = Annotated[str, StringConstraints(min_length=1, max_length=3000)]
Sentence = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=300)]
Rubles = Annotated[int, Field(ge=0, le=10_000_000)]
PositiveRubles = Annotated[int, Field(ge=1, le=10_000_000)]
Decision = Literal["approved", "denied"]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class Product(Contract):
    name: Label
    value_rub: PositiveRubles


class PolicyClause(Contract):
    id: Label
    text: Excerpt
    kind: Literal["coverage", "exclusion", "condition"]
    events: Annotated[tuple[Label, ...], Field(min_length=1)]


class Policy(Contract):
    version: Label
    premium_rub: Rubles
    limit_rub: Rubles
    clauses: Annotated[tuple[PolicyClause, ...], Field(min_length=1, max_length=20)]

    @model_validator(mode="after")
    def unique_clause_ids(self) -> Self:
        if len({clause.id for clause in self.clauses}) != len(self.clauses):
            raise ValueError("Policy clause IDs must be unique")
        return self


class OfferInput(Contract):
    product: Product
    policy: Policy


class OfferDraft(Contract):
    coverage_sentence: Sentence
    exclusions_sentence: Sentence

    @field_validator("coverage_sentence", "exclusions_sentence")
    @classmethod
    def single_sentence(cls, sentence: str) -> str:
        if not re.fullmatch(r"[^.!?…\r\n]+\.", sentence):
            raise ValueError("Each field must be one sentence without abbreviations or line breaks")
        return sentence


class OfferResult(Contract):
    sentences: Annotated[tuple[Sentence, ...], Field(min_length=3, max_length=3)]
    policy_version: Label
    premium_rub: Rubles


class ClaimInput(OfferInput):
    description: Description
    verified_damage_rub: PositiveRubles | None = None
    terms: SimulationTerms = Field(default_factory=SimulationTerms)

    @model_validator(mode="after")
    def validate_terms(self) -> Self:
        self.terms.validate_amounts(self.product.value_rub)
        if self.terms.remaining_limit is not None and self.terms.remaining_limit > self.policy.limit_rub:
            raise ValueError("Остаток лимита не может превышать лимит полиса")
        return self


class ClaimFacts(Contract):
    event: Label | None
    event_excerpt: Excerpt | None
    details: Annotated[tuple[Excerpt, ...], Field(max_length=8)]

    @model_validator(mode="after")
    def event_has_evidence(self) -> Self:
        if (self.event is None) != (self.event_excerpt is None):
            raise ValueError("The event code and its source excerpt must be provided together")
        return self


class Citation(Contract):
    clause_id: Label
    quote: Excerpt


class ClaimDraft(Contract):
    decision: Decision | None
    explanation: Description
    citations: Annotated[tuple[Citation, ...], Field(max_length=10)]
    facts: ClaimFacts
    missing_information: Annotated[tuple[Sentence, ...], Field(max_length=5)]

    @model_validator(mode="after")
    def complete_verdict_or_questions(self) -> Self:
        if self.decision is None:
            if not self.missing_information:
                raise ValueError("A claim without a decision must ask a question")
        elif not self.citations or not self.facts.event or self.missing_information:
            raise ValueError("A decision requires evidence and citations without open questions")
        return self


class PayoutInput(Contract):
    event: Label
    damage_rub: PositiveRubles
    item_value_rub: PositiveRubles
    policy_limit_rub: Rubles
    terms: SimulationTerms = Field(default_factory=SimulationTerms)


class ClaimResult(ClaimDraft):
    status: Literal["decided", "needs_information"]
    policy_version: Label
    payout_input: PayoutInput | None = None
    payout_rub: Rubles | None = None
