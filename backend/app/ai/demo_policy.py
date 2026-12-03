from ..simulations import (
    COVERAGE_TEXT,
    COVERED_EVENTS,
    EXCLUSION_TEXT,
    EXCLUDED_EVENTS,
    SimulationInput,
    demo_premium,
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
        ),
    )


def calculate_demo_payout(data: PayoutInput) -> int:
    if data.policy_limit_rub != data.item_value_rub:
        raise ValueError("The simulation calculator requires the demo policy limit")
    return simulate(SimulationInput(
        value=data.item_value_rub, damage=data.damage_rub, event=data.event,
    )).payout
