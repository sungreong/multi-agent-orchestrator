from datetime import date, datetime

from sqlalchemy import JSON, DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.user import new_id, utcnow


class DevelopmentRequest(Base):
    __tablename__ = "development_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    requester_id: Mapped[str] = mapped_column(String(36), index=True)
    requester: Mapped[str] = mapped_column(String(255))
    version_id: Mapped[str] = mapped_column(String(36))
    agent_name: Mapped[str] = mapped_column(String(255))
    version_number: Mapped[int]
    category: Mapped[str] = mapped_column(String(24), default="other")
    priority: Mapped[str] = mapped_column(String(16), default="normal")
    title: Mapped[str] = mapped_column(String(120))
    body: Mapped[str] = mapped_column(Text)
    recipient_id: Mapped[str | None] = mapped_column(String(36))
    public_summary: Mapped[str | None] = mapped_column(Text)
    due_date: Mapped[date | None]
    progress: Mapped[int | None]
    release: Mapped[str | None] = mapped_column(String(300))
    status_revision: Mapped[int] = mapped_column(default=1)
    status: Mapped[str] = mapped_column(String(20), default="open", index=True)
    assignee_id: Mapped[str | None] = mapped_column(String(36))
    assignee: Mapped[str | None] = mapped_column(String(255))
    revision: Mapped[int] = mapped_column(default=1)
    events: Mapped[list[dict]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class BoardReaction(Base):
    __tablename__ = "board_reactions"

    ticket_id: Mapped[str] = mapped_column(ForeignKey("development_requests.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    viewed: Mapped[bool] = mapped_column(default=False)
    liked: Mapped[bool] = mapped_column(default=False)
    watching: Mapped[bool] = mapped_column(default=False)
    seen_revision: Mapped[int] = mapped_column(default=0)


class BoardComment(Base):
    __tablename__ = "board_comments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    ticket_id: Mapped[str] = mapped_column(ForeignKey("development_requests.id", ondelete="CASCADE"), index=True)
    author: Mapped[str] = mapped_column(String(255))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
