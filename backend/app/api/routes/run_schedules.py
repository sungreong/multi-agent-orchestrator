from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import get_current_user, get_request_id
from app.models.run_schedule import RunSchedule
from app.models.user import User
from app.schemas.common import MessageResponse, OrmModel
from app.services.run_scheduler import (
    MAX_INTERVAL_MINUTES,
    MAX_SCHEDULES_PER_USER,
    MIN_INTERVAL_MINUTES,
    RunScheduleService,
)

session_dependency = Depends(get_session)
user_dependency = Depends(get_current_user)
router = APIRouter(prefix="/api/run-schedules", tags=["run-schedules"])


class RunScheduleCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    input_message: str = Field(min_length=1, max_length=8000)
    selected_agent_version_ids: list[str] = Field(min_length=1, max_length=5)
    kind: Literal["interval", "daily"] = "daily"
    interval_minutes: int | None = Field(default=None, ge=MIN_INTERVAL_MINUTES, le=MAX_INTERVAL_MINUTES)
    time_of_day: str | None = Field(default=None, max_length=5)
    weekdays: list[int] = Field(default_factory=list, max_length=7)
    timezone: str = Field(default="UTC", min_length=1, max_length=64)


class RunScheduleStatusUpdate(BaseModel):
    status: Literal["active", "paused"]


class RunScheduleRead(OrmModel):
    id: str
    name: str
    input_message: str
    agent_version_ids: list[str]
    agent_names: list[str]
    kind: str
    interval_minutes: int | None
    time_of_day: str | None
    weekdays: list[int]
    timezone: str
    status: str
    next_run_at: datetime | None
    last_run_at: datetime | None
    last_status: str | None
    last_error: str
    last_run_id: str | None
    last_session_id: str | None
    consecutive_failures: int
    created_at: datetime


class RunScheduleListRead(BaseModel):
    items: list[RunScheduleRead]
    max_schedules: int = MAX_SCHEDULES_PER_USER
    min_interval_minutes: int = MIN_INTERVAL_MINUTES
    max_interval_minutes: int = MAX_INTERVAL_MINUTES


@router.get("", response_model=RunScheduleListRead)
async def list_run_schedules(
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> RunScheduleListRead:
    items = await RunScheduleService(session).list_for_user(user)
    return RunScheduleListRead(items=[RunScheduleRead.model_validate(item) for item in items])


@router.post("", response_model=RunScheduleRead)
async def create_run_schedule(
    payload: RunScheduleCreate,
    request: Request,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> RunSchedule:
    return await RunScheduleService(session).create(
        user,
        name=payload.name,
        input_message=payload.input_message,
        agent_version_ids=payload.selected_agent_version_ids,
        kind=payload.kind,
        interval_minutes=payload.interval_minutes,
        time_of_day=payload.time_of_day,
        weekdays=payload.weekdays,
        timezone=payload.timezone,
        request_id=get_request_id(request),
    )


@router.patch("/{schedule_id}", response_model=RunScheduleRead)
async def update_run_schedule_status(
    schedule_id: str,
    payload: RunScheduleStatusUpdate,
    request: Request,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> RunSchedule:
    return await RunScheduleService(session).set_status(
        user, schedule_id, payload.status, get_request_id(request)
    )


@router.delete("/{schedule_id}", response_model=MessageResponse)
async def delete_run_schedule(
    schedule_id: str,
    request: Request,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> MessageResponse:
    await RunScheduleService(session).delete(user, schedule_id, get_request_id(request))
    return MessageResponse(message="스케줄을 삭제했습니다.")
