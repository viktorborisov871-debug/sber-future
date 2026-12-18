from typing import Annotated, Literal

from pydantic import Field, StringConstraints, model_validator

from ..schemas import Contract, Description, Excerpt, Label, Rubles

Price = Annotated[float, Field(ge=0, le=10_000_000, allow_inf_nan=False, multiple_of=0.01)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
Risk = Literal["damage", "liquid", "voltage"]
Event = Literal["drop", "water", "voltage", "defect", "intent", "theft", "outside_term", "unknown"]
Kind = Literal["coverage", "exclusion", "activation", "franchise", "total_loss", "wear", "limit", "remedy"]
Verdict = Literal["covered", "not_covered", "partial"]


class LabRequest(Contract):
    store: Literal["ozon", "dns"]
    product_name: Name
    product_price: Annotated[Price, Field(gt=0)]
    category: Name | None = None
    store_insurance_name: Name | None = None
    store_insurance_price: Price | None = None
    user_situation: Annotated[Description, Field(max_length=1000)]
    selected_risks: Annotated[list[Risk], Field(min_length=1, max_length=3)]

    @model_validator(mode="after")
    def unique_risks(self):
        if len(set(self.selected_risks)) != len(self.selected_risks):
            raise ValueError("Duplicate risks")
        return self


class Clause(Contract):
    program: Label
    version: Label
    document_id: Label
    clause_id: Label
    kind: Kind
    event: Event | None = None
    quote: Annotated[Excerpt, Field(max_length=800)]

    @model_validator(mode="after")
    def scoped(self):
        if (self.kind in ("coverage", "exclusion")) != (self.event is not None):
            raise ValueError("Only coverage and exclusion require an event")
        if self.event == "unknown" or not self.quote.strip():
            raise ValueError("Unusable clause")
        return self


class Program(Contract):
    name: Label
    version: Label
    product_type: Literal["accidental", "delivery", "warranty", "other"]
    # Set only by a trusted server adapter for this product and selected options.
    reviewed: bool = False
    conflict: bool = False
    clauses: Annotated[tuple[Clause, ...], Field(max_length=24)] = ()


class LabContext(Contract):
    request: LabRequest
    program: Program | None = None
    sber_price: Price | None = None
    alternative: Program | None = None
    # Optional result from the team's calculator, for the matching franchise clause.
    deductible_rub: Rubles | None = None
    demo: bool = False


class Finding(Contract):
    event: Event
    excerpt: Excerpt
    verdict: Verdict
    clause_id: str
    document_id: str
    quote: str


class Pitfalls(Contract):
    claim_advice: str
    activation_terms: str
    franchise: str
    total_loss_and_wear: str


class Comparison(Contract):
    sber_price: Price | None
    store_price: Price | None
    savings: float | None
    summary: str


class LabResult(Contract):
    verdict: Verdict
    verdict_title: str
    human_explanation: str
    rule_reference: str
    pitfalls: Pitfalls
    comparison: Comparison
    status: Literal["assessed", "needs_information"]
    missing_information: tuple[str, ...]
    citations: tuple[Clause, ...]
    alternative_citations: tuple[Clause, ...]
    source: Literal["gigachat", "server", "demo_cache"]
    demo: bool
