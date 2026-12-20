from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent_runtime.events import stream_runtime_events
from app.core.database import get_session
from app.core.errors import ApiError, register_exception_handlers
from app.core.logging import configure_logging
from app.core.security import require_internal_token
from app.models.run import AgentRun
from app.schemas.runtime import RuntimeRunRequest
from app.services.run_lifecycle import end_unfinished_run

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


def create_runtime_app() -> FastAPI:
    configure_logging()
    app = FastAPI(title="Agent Runtime")
    register_exception_handlers(app)

    @app.get("/internal/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/internal/runs/{run_id}/stream")
    async def stream_run(
        run_id: str,
        payload: RuntimeRunRequest,
        _internal: None = Depends(require_internal_token),
        session: AsyncSession = Depends(get_session),
    ) -> StreamingResponse:
        payload.run_id = run_id
        return StreamingResponse(
            stream_runtime_events(session, payload),
            media_type="text/event-stream",
            headers=SSE_HEADERS,
        )

    @app.post("/internal/runs/{run_id}/cancel")
    async def cancel_run(
        run_id: str,
        _internal: None = Depends(require_internal_token),
        session: AsyncSession = Depends(get_session),
    ) -> dict[str, str]:
        run = await session.get(AgentRun, run_id)
        if run is None:
            raise ApiError("not_found", "Run not found", 404)
        await end_unfinished_run(session, run_id, run.user_id, "runtime_cancelled", cancel=True)
        await session.refresh(run)
        return {"run_id": run_id, "status": run.status}

    return app


app = create_runtime_app()
