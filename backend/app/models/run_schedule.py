from __future__ import annotations

from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.user import new_id, utcnow


class RunSchedule(Base):
    """사용자가 직접 켠(opt-in) 에이전트 반복 실행 스케줄."""

    __tablename__ = "run_schedules"
    __table_args__ = (Index("ix_run_schedules_due", "status", "next_run_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    owner_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    input_message: Mapped[str] = mapped_column(Text)
    agent_version_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    agent_names: Mapped[list[str]] = mapped_column(JSON, default=list)

    # kind: "interval"(N분마다) | "daily"(타임존 기준 매일/요일 지정 HH:MM)
    kind: Mapped[str] = mapped_column(String(16), default="daily")
    interval_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    time_of_day: Mapped[str | None] = mapped_column(String(5), nullable=True)
    weekdays: Mapped[list[int]] = mapped_column(JSON, default=list)  # 0=월 ... 6=일, 빈 목록=매일
    timezone: Mapped[str] = mapped_column(String(64), default="UTC")

    status: Mapped[str] = mapped_column(String(16), default="active")  # active | paused
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # 프로세스 간 중복 실행 방지용 claim/lease
    claim_token: Mapped[str | None] = mapped_column(String(36), nullable=True)
    claimed_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_status: Mapped[str | None] = mapped_column(String(16), nullable=True)
    last_error: Mapped[str] = mapped_column(Text, default="")
    last_run_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    last_session_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    consecutive_failures: Mapped[int] = mapped_column(Integer, default=0)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
