from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.user import new_id, utcnow

if TYPE_CHECKING:
    from app.models.agent import AgentVersion


class Tool(Base):
    __tablename__ = "tools"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(255), index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    tool_type: Mapped[str] = mapped_column(String(32), default="python")
    execution_strategy: Mapped[str] = mapped_column(String(32), default="sandbox")
    group_name: Mapped[str] = mapped_column(String(120), default="기본", index=True)
    status: Mapped[str] = mapped_column(String(32), default="active", index=True)
    version_number: Mapped[int] = mapped_column(Integer, default=1)
    script_code: Mapped[str] = mapped_column(Text)
    input_schema_json: Mapped[dict] = mapped_column(JSON, default=dict)
    package_names: Mapped[list[str]] = mapped_column(JSON, default=list)
    test_cases_json: Mapped[list[dict]] = mapped_column(JSON, default=list)
    timeout_seconds: Mapped[int] = mapped_column(Integer, default=3)
    created_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    updated_by_user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class AgentVersionTool(Base):
    __tablename__ = "agent_version_tools"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    agent_version_id: Mapped[str] = mapped_column(ForeignKey("agent_versions.id"), index=True)
    tool_id: Mapped[str] = mapped_column(ForeignKey("tools.id"), index=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    agent_version: Mapped["AgentVersion"] = relationship(back_populates="tool_links")
    tool: Mapped[Tool] = relationship()
