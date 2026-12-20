from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import get_current_user
from app.models.user import User
from app.services.agent_preferences import (
    MAX_COMMENT_CHARS,
    MAX_MEMORY_CHARS,
    AgentPreferencesService,
)

session_dependency = Depends(get_session)
user_dependency = Depends(get_current_user)
router = APIRouter(tags=["agent-preferences"])


class MemoryCreate(BaseModel):
    agent_id: str = Field(min_length=1, max_length=36)
    content: str = Field(max_length=MAX_MEMORY_CHARS * 2)


class MemoryUpdate(BaseModel):
    content: str | None = Field(default=None, max_length=MAX_MEMORY_CHARS * 2)
    enabled: bool | None = None


class MemoryEnabled(BaseModel):
    enabled: bool


class MemoryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    agent_id: str
    content: str
    enabled: bool
    created_at: datetime
    updated_at: datetime


class FeedbackWrite(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(default="", max_length=MAX_COMMENT_CHARS * 2)


class FeedbackRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    run_id: str
    rating: int
    comment: str
    created_at: datetime
    updated_at: datetime


class FeedbackHistoryItem(FeedbackRead):
    input_message: str
    answer_preview: str


def _service(session: AsyncSession) -> AgentPreferencesService:
    return AgentPreferencesService(session)


# ---- memory ----
@router.get("/api/agent-memories", response_model=list[MemoryRead])
async def list_memories(
    agent_id: str | None = Query(default=None),
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
):
    return await _service(session).list_memories(user.id, agent_id)


@router.post("/api/agent-memories", response_model=MemoryRead, status_code=201)
async def create_memory(
    payload: MemoryCreate,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
):
    return await _service(session).create_memory(user.id, payload.agent_id, payload.content)


@router.patch("/api/agent-memories/{memory_id}", response_model=MemoryRead)
async def update_memory(
    memory_id: str,
    payload: MemoryUpdate,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
):
    return await _service(session).update_memory(user.id, memory_id, payload.content, payload.enabled)


@router.delete("/api/agent-memories/{memory_id}")
async def delete_memory(
    memory_id: str,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> dict:
    await _service(session).delete_memory(user.id, memory_id)
    return {"deleted": 1}


@router.delete("/api/agent-memories/agents/{agent_id}")
async def clear_agent_memories(
    agent_id: str,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> dict:
    return {"deleted": await _service(session).clear_memories(user.id, agent_id)}


@router.put("/api/agent-memories/agents/{agent_id}/enabled")
async def set_agent_memory_enabled(
    agent_id: str,
    payload: MemoryEnabled,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> dict:
    count = await _service(session).set_agent_memory_enabled(user.id, agent_id, payload.enabled)
    return {"updated": count, "enabled": payload.enabled}


# ---- answer feedback ----
@router.get("/api/answer-feedback", response_model=list[FeedbackHistoryItem])
async def list_my_feedback(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
):
    rows = await _service(session).list_feedback(user.id, limit, offset)
    return [
        FeedbackHistoryItem(
            **FeedbackRead.model_validate(fb).model_dump(),
            input_message=run.input_message[:300],
            answer_preview=(run.final_answer or "")[:300],
        )
        for fb, run in rows
    ]


@router.get("/api/runs/{run_id}/feedback", response_model=FeedbackRead | None)
async def get_feedback(
    run_id: str,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
):
    return await _service(session).get_feedback(user.id, run_id)


@router.put("/api/runs/{run_id}/feedback", response_model=FeedbackRead)
async def put_feedback(
    run_id: str,
    payload: FeedbackWrite,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
):
    return await _service(session).upsert_feedback(user.id, run_id, payload.rating, payload.comment)


@router.delete("/api/runs/{run_id}/feedback")
async def delete_feedback(
    run_id: str,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> dict:
    await _service(session).delete_feedback(user.id, run_id)
    return {"deleted": 1}
