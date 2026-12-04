from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import model_validator

from ..simulations import SimulationTerms
from .agents import OfferAgent
from .demo_policy import policy_for
from .gigachat import GigaChatError, GigaChatUnavailable
from .graph import ClaimWorkflow
from .schemas import ClaimInput, ClaimResult, Description, OfferInput, OfferResult, PositiveRubles, Product
from .validation import InvalidAgentOutput

router = APIRouter(prefix="/api/ai", tags=["AI demo"])


class DemoClaimRequest(Product, SimulationTerms):
    description: Description
    damage_rub: PositiveRubles | None = None

    @model_validator(mode="after")
    def validate_limit(self):
        self.validate_amounts(self.value_rub)
        return self


def get_offer_agent(request: Request) -> OfferAgent:
    agent = getattr(request.app.state, "offer_agent", None)
    if agent is None:
        raise setup_error(request)
    return agent


def get_claim_workflow(request: Request) -> ClaimWorkflow:
    workflow = getattr(request.app.state, "claim_workflow", None)
    if workflow is None:
        raise setup_error(request)
    return workflow


def setup_error(request: Request) -> HTTPException:
    code = getattr(request.app.state, "ai_setup_error", "gigachat_not_configured")
    return HTTPException(503, detail={"code": code})


def ai_http_error(error: Exception) -> HTTPException:
    if isinstance(error, GigaChatUnavailable):
        return HTTPException(503, detail={"code": "gigachat_unavailable", "reason": str(error)})
    if isinstance(error, GigaChatError):
        return HTTPException(502, detail={"code": "gigachat_error", "reason": str(error)})
    return HTTPException(502, detail={"code": "invalid_ai_response", "reason": str(error)})


@router.post("/offers")
async def make_offer(data: Product, agent: Annotated[OfferAgent, Depends(get_offer_agent)]) -> OfferResult:
    try:
        return await agent.run(OfferInput(product=data, policy=policy_for(data)))
    except (GigaChatError, InvalidAgentOutput) as error:
        raise ai_http_error(error) from None


@router.post("/claims")
async def analyze_claim(
    data: DemoClaimRequest,
    workflow: Annotated[ClaimWorkflow, Depends(get_claim_workflow)],
) -> ClaimResult:
    product = Product(name=data.name, value_rub=data.value_rub)
    try:
        return await workflow.run(ClaimInput(
            product=product,
            policy=policy_for(product),
            description=data.description,
            verified_damage_rub=data.damage_rub,
            terms=SimulationTerms(**data.model_dump(include=set(SimulationTerms.model_fields))),
        ))
    except (GigaChatError, InvalidAgentOutput) as error:
        raise ai_http_error(error) from None
