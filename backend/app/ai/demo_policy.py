from ..simulations import (
    COVERAGE_TEXT,
    COVERED_EVENTS,
    DEMO_RULES,
    EXCLUSION_TEXT,
    EXCLUDED_EVENTS,
    SimulationInput,
    demo_premium,
    eligibility,
    simulate,
)
from .schemas import PayoutInput, Policy, PolicyClause, Product


def policy_for(product: Product) -> Policy:
    return Policy(
        version="demo-v1",
        premium_rub=demo_premium(product.value_rub),
        limit_rub=product.value_rub,
        clauses=(
            PolicyClause(id="§ 1", text=COVERAGE_TEXT, kind="coverage", events=COVERED_EVENTS),
            PolicyClause(id="§ 2", text=EXCLUSION_TEXT, kind="exclusion", events=EXCLUDED_EVENTS),
            *(
                PolicyClause(id=clause_id, text=text, kind="condition", events=events)
                for decision, events in (
                    ("limit_exhausted", COVERED_EVENTS),
                    ("outside_term", COVERED_EVENTS + EXCLUDED_EVENTS),
                    ("within_deductible", COVERED_EVENTS),
                )
                for clause_id, text in (DEMO_RULES[decision],)
            ),
        ),
    )


def simulation_input(data: PayoutInput) -> SimulationInput:
    terms = data.terms.model_dump()
    if terms["remaining_limit"] is None:
        terms["remaining_limit"] = data.policy_limit_rub
    return SimulationInput(value=data.item_value_rub, damage=data.damage_rub, event=data.event, **terms)


def demo_denial_clause(data: PayoutInput) -> str | None:
    decision = eligibility(simulation_input(data))
    return None if decision == "covered" else DEMO_RULES[decision][0]


def calculate_demo_payout(data: PayoutInput) -> int:
    return simulate(simulation_input(data)).payout
