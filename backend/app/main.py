from contextlib import asynccontextmanager

from fastapi import FastAPI
from starlette.concurrency import run_in_threadpool

from . import extension_api, extension_store
from .ai.gigachat import GigaChatClient, GigaChatConfig, GigaChatError


@asynccontextmanager
async def lifespan(app: FastAPI):
    await run_in_threadpool(extension_store.initialize)
    app.state.extension_model = None
    try:
        config = GigaChatConfig.from_env()
        model = GigaChatClient(config) if config is not None else None
    except (GigaChatError, OSError):
        model = None

    if model is None:
        yield
        return

    async with model:
        app.state.extension_model = model
        yield


app = FastAPI(title="Sber Future Extension API", lifespan=lifespan)
app.include_router(extension_api.router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
