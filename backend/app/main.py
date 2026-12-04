
from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.concurrency import run_in_threadpool

from app import models
from app.config import APP_TITLE, APP_VERSION
from app.database import create_tables
from app.routers import (
    products,
    purchases,
    policies,
    claims,
)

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
    # Инициализация базы данных
    create_tables()

    # Инициализация хранилища полисов из main
    await run_in_threadpool(policy_store.initialize)

    # Подготовка AI-компонентов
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
        app.state.claim_workflow = ClaimWorkflow(
            ClaimAgent(model),
            calculate_demo_payout,
            demo_denial_clause,
        )
        yield


app = FastAPI(
    title=APP_TITLE,
    version=APP_VERSION,
    description="Backend for Sber Future insurance project",
    lifespan=lifespan,
)


# API товаров, покупок, полисов и заявлений из твоей ветки
app.include_router(products.router)
app.include_router(purchases.router)
app.include_router(policies.router)
app.include_router(claims.router)

# AI API из main
app.include_router(ai_router)

# API полисов из main
app.include_router(policy_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# Существующий API симуляций
app.post("/api/simulations", response_model=Simulation)(simulate)
