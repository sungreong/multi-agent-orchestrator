from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import (
    admin,
    admin_observability,
    agent_preferences,
    agents,
    auth,
    chats,
    development_requests,
    request_board,
    guardrails,
    health,
    help_guides,
    hub,
    incidents,
    knowledge_health,
    model_profiles,
    prompt_assets,
    run_schedules,
    runs,
    shared_combos,
    tools,
)
from app.api.routes import settings as runtime_settings
from app.core.config import get_settings
from app.core.database import AsyncSessionLocal
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging
from app.core.request_id import RequestIdMiddleware
from app.core.seed import seed_defaults
from app.services.run_scheduler import scheduler_loop


@asynccontextmanager
async def lifespan(_app: FastAPI):
    async with AsyncSessionLocal() as session:
        await seed_defaults(session)
    scheduler = asyncio.create_task(scheduler_loop(), name="run-scheduler")
    try:
        yield
    finally:
        scheduler.cancel()
        with suppress(asyncio.CancelledError):
            await scheduler


def create_app() -> FastAPI:
    configure_logging()
    settings = get_settings()
    app = FastAPI(title=settings.app_name, lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_origin_regex=settings.backend_cors_origin_regex,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(RequestIdMiddleware)
    register_exception_handlers(app)
    app.include_router(health.router)
    app.include_router(agent_preferences.router)
    app.include_router(knowledge_health.router)
    app.include_router(run_schedules.router)
    app.include_router(shared_combos.router)
    app.include_router(auth.router)
    app.include_router(agents.router)
    app.include_router(prompt_assets.router)
    app.include_router(hub.router)
    app.include_router(incidents.router)
    app.include_router(model_profiles.router)
    app.include_router(chats.router)
    app.include_router(development_requests.router)
    app.include_router(request_board.router)
    app.include_router(runs.router)
    app.include_router(runtime_settings.router)
    app.include_router(tools.router)
    app.include_router(help_guides.router)
    app.include_router(admin.router)
    app.include_router(admin_observability.router)
    app.include_router(guardrails.router)
    return app


app = create_app()
