
from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.concurrency import run_in_threadpool

from . import extension_api, extension_store, policy_store
from . import models as insurance_models  # noqa: F401
from .database import create_tables
from .routers import claims, policies, products, purchases

from .ai.agents import ClaimAgent, OfferAgent
from .ai.api import router as ai_router
from .ai.demo_policy import calculate_demo_payout, demo_denial_clause
from .ai.gigachat import GigaChatClient, GigaChatConfig, GigaChatError
from .ai.graph import ClaimWorkflow
from .policy_api import router as policy_router
from .simulations import Simulation, simulate


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Инициализация существующей базы основного проекта.
    await run_in_threadpool(policy_store.initialize)
    await run_in_threadpool(extension_store.initialize)

    # Инициализация таблиц нового SQLAlchemy-модуля.
    await run_in_threadpool(create_tables)

    app.state.extension_model = None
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
        app.state.extension_model = model
        app.state.offer_agent = OfferAgent(model)
        app.state.claim_workflow = ClaimWorkflow(
            ClaimAgent(model),
            calculate_demo_payout,
            demo_denial_clause,
        )
        yield


app = FastAPI(
    title="Sber Future API",
    version="0.1.0",
    lifespan=lifespan,
)


# Существующий функционал основного проекта.
app.include_router(ai_router)
app.include_router(policy_router)
app.include_router(extension_api.router)


# Новый SQLAlchemy-модуль.
app.include_router(products.router)
app.include_router(purchases.router)
app.include_router(policies.router)
app.include_router(claims.router)


# Существующая симуляция страховых выплат.
app.post(
    "/api/simulations",
    response_model=Simulation,
)(simulate)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
