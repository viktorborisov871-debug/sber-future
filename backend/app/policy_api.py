from datetime import UTC, date as Date, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import Field, field_validator, model_validator
from starlette.concurrency import run_in_threadpool

from . import policy_store
from .ai.api import ai_http_error, get_claim_workflow
from .ai.demo_policy import policy_for
from .ai.gigachat import GigaChatError
from .ai.schemas import ClaimInput, Contract, Description, PositiveRubles, Product
from .ai.validation import InvalidAgentOutput
from .simulations import DEMO_RULES, Event, SimulationInput, SimulationTerms, demo_premium, simulate

router = APIRouter(prefix="/api", tags=["Demo policies"])
COOKIE = "sber_future_session"
CATALOG = {
    "phone": ("iPhone 13 Pro", 74_990),
    "laptop": ("MacBook Pro 14″", 149_990),
    "watch": ("Apple Watch Series 4", 19_990),
    "headphones": ("Beats Flex", 6_990),
    "tablet": ("Galaxy Tab S8+", 59_990),
    "speaker": ("Amazon Echo Plus", 12_990),
}


class OrderLine(Contract):
    product_id: str
    quantity: Annotated[int, Field(ge=1, le=99)]
    insured: bool

    @field_validator("product_id")
    @classmethod
    def known_product(cls, value):
        if value not in CATALOG:
            raise ValueError("Неизвестный товар")
        return value


class Order(Contract):
    id: UUID = Field(strict=False)
    lines: Annotated[list[OrderLine], Field(min_length=1, max_length=len(CATALOG))]

    @model_validator(mode="after")
    def distinct_products(self):
        if len({line.product_id for line in self.lines}) != len(self.lines):
            raise ValueError("Товар должен быть указан один раз")
        return self


class ClaimSubmission(Contract):
    id: UUID = Field(strict=False)
    date: Date = Field(strict=False)
    description: Description
    damage: PositiveRubles
    source: Literal["demo", "ai"]
    event: Event | None = None

    @model_validator(mode="after")
    def valid_event(self):
        if self.date > datetime.now(UTC).date():
            raise ValueError("Дата происшествия не может быть в будущем")
        if (self.source == "demo") != (self.event is not None):
            raise ValueError("Укажите тип происшествия для демонстрационного расчёта")
        return self


def current_owner(request: Request) -> str:
    owner = policy_store.owner_id(request.cookies.get(COOKIE))
    if owner is None:
        raise HTTPException(401, detail={"code": "session_required"})
    return owner


@router.get("/policies")
def read_cabinet(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    owner = policy_store.owner_id(request.cookies.get(COOKIE))
    if owner is None:
        token, owner = policy_store.new_session()
        response.set_cookie(COOKIE, token, max_age=365 * 86_400, httponly=True,
                            samesite="lax", secure=request.url.scheme == "https")
    return policy_store.cabinet(owner)


@router.post("/orders")
def purchase(data: Order, owner: Annotated[str, Depends(current_owner)]):
    order_id = f"DEMO-{data.id}"
    start = datetime.now(UTC)
    end = start + timedelta(days=365)
    policies = []
    total = 0
    for line in data.lines:
        name, price = CATALOG[line.product_id]
        premium = demo_premium(price) if line.insured else 0
        total += (price + premium) * line.quantity
        if line.insured:
            version = policy_for(Product(name=name, value_rub=price)).version
            for _ in range(line.quantity):
                policies.append({
                    "id": f"POL-{uuid4()}", "name": name, "price": price, "remaining": price,
                    "start": int(start.timestamp() * 1_000), "end": int(end.timestamp() * 1_000),
                    "version": version,
                })
    receipt = {"id": order_id, "total": total, "policies": [policy["id"] for policy in policies]}
    return policy_store.save_order(owner, order_id, data.model_dump_json(), receipt, policies)


@router.post("/policies/{policy_id}/claims")
async def submit_claim(policy_id: str, data: ClaimSubmission, request: Request,
                       owner: Annotated[str, Depends(current_owner)]):
    claim_id = str(data.id)
    submitted = data.model_dump_json()
    policy, existing = await run_in_threadpool(policy_store.claim_context, owner, policy_id, claim_id, submitted)
    if existing is not None:
        return existing
    terms = SimulationTerms(
        remaining_limit=policy["remaining"],
        policy_start=datetime.fromtimestamp(policy["start"] / 1_000, UTC).date(),
        policy_end=datetime.fromtimestamp(policy["end"] / 1_000, UTC).date(),
        event_date=data.date,
    )
    product = Product(name=policy["name"], value_rub=policy["price"])
    contract = policy_for(product)
    if contract.version != policy["version"]:
        raise HTTPException(409, detail={"code": "policy_version_unavailable"})
    if data.source == "ai":
        try:
            decision = await get_claim_workflow(request).run(ClaimInput(
                product=product, policy=contract, description=data.description,
                verified_damage_rub=data.damage, terms=terms,
            ))
        except (GigaChatError, InvalidAgentOutput) as error:
            raise ai_http_error(error) from None
        status = decision.decision or "needs_information"
        result = {
            "status": status, "event": decision.facts.event or "",
            "payout": 0 if status == "denied" else decision.payout_rub, "explanation": decision.explanation,
            "citations": [item.model_dump() for item in decision.citations],
            "questions": decision.missing_information,
        }
    else:
        assert data.event is not None
        decision = simulate(SimulationInput(value=policy["price"], damage=data.damage, event=data.event,
                                            **terms.model_dump()))
        clause, quote = DEMO_RULES[decision.decision]
        result = {
            "status": "approved" if decision.decision == "covered" else "denied",
            "event": data.event, "payout": decision.payout, "explanation": quote,
            "citations": [{"clause_id": clause, "quote": quote}], "questions": [],
        }
    result.update(id=policy_id, claimId=claim_id, date=data.date.isoformat(),
                  description=data.description, source=data.source, ok=result["status"] == "approved")
    return await run_in_threadpool(policy_store.save_claim, owner, policy_id, claim_id, submitted,
                                   policy["remaining"], result)
