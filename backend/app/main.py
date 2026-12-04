from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.concurrency import run_in_threadpool

from . import policy_store
from .ai.agents import ClaimAgent, OfferAgent
from .ai.api import router as ai_router
from .ai.demo_policy import calculate_demo_payout, demo_denial_clause
from .ai.gigachat import GigaChatClient, GigaChatConfig, GigaChatError
from .ai.graph import ClaimWorkflow
from .policy_api import router as policy_router
from .simulations import Simulation, simulate


@asynccontextmanager
async def lifespan(app: FastAPI):
    await run_in_threadpool(policy_store.initialize)
    app.state.offer_agent = None
    app.state.claim_workflow = None
    app.state.ai_setup_error = "gigachat_not_configured"
    try:
        config = GigaChatConfig.from_env()
        model = GigaChatClient(config) if config is not None else None
    except (GigaChatError, OSError):
        app.state.ai_setup_error = "gigachat_invalid_config"
        model = None
    if model is None:
        yield
        return
    async with model:
        app.state.offer_agent = OfferAgent(model)
        app.state.claim_workflow = ClaimWorkflow(ClaimAgent(model), calculate_demo_payout, demo_denial_clause)
        yield


app = FastAPI(title="Sber Future API", version="0.1.0", lifespan=lifespan)
app.include_router(ai_router)
app.include_router(policy_router)
app.post("/api/simulations", response_model=Simulation)(simulate)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
