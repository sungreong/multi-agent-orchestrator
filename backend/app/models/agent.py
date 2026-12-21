from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.user import new_id, utcnow

if TYPE_CHECKING:
    from app.models.tool import AgentVersionTool, Tool


class Agent(Base):
    __tablename__ = "agents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    owner_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(255), index=True)
    short_description: Mapped[str] = mapped_column(String(500), default="")
    long_description: Mapped[str] = mapped_column(Text, default="")
    visibility: Mapped[str] = mapped_column(String(32), default="private", index=True)
    status: Mapped[str] = mapped_column(String(32), default="draft", index=True)
    current_published_version_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    versions: Mapped[list["AgentVersion"]] = relationship(
        back_populates="agent",
        cascade="all, delete-orphan",
        order_by="AgentVersion.version_number.desc()",
    )


class AgentVersion(Base):
    __tablename__ = "agent_versions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    agent_id: Mapped[str] = mapped_column(ForeignKey("agents.id"), index=True)
    version_number: Mapped[int] = mapped_column(Integer, default=1)
    lifecycle_status: Mapped[str] = mapped_column(String(32), default="draft", index=True)
    system_prompt: Mapped[str] = mapped_column(Text, default="")
    system_prompt_ref_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    system_prompt_path: Mapped[str] = mapped_column(String(500), default="")
    model_provider: Mapped[str] = mapped_column(String(100), default="fake")
    model_name: Mapped[str] = mapped_column(String(150), default="fake-deterministic")
    temperature: Mapped[float] = mapped_column(Float, default=0.2)
    max_output_tokens: Mapped[int] = mapped_column(Integer, default=800)
    runtime_config_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    agent: Mapped[Agent] = relationship(back_populates="versions")
    prompt_assets: Mapped[list["PromptAsset"]] = relationship(
        back_populates="agent_version", cascade="all, delete-orphan"
    )
    tool_links: Mapped[list["AgentVersionTool"]] = relationship(
        back_populates="agent_version",
        cascade="all, delete-orphan",
        order_by="AgentVersionTool.sort_order",
    )

    @property
    def tools(self) -> list["Tool"]:
        return [link.tool for link in self.tool_links if link.tool is not None]

    @property
    def example_questions(self) -> list[str]:
        raw = (self.runtime_config_json or {}).get("example_questions", [])
        if not isinstance(raw, list):
            return []
        return [str(item).strip() for item in raw if str(item).strip()][:3]


class PromptAsset(Base):
    __tablename__ = "prompt_assets"
    document_meta: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    agent_version_id: Mapped[str] = mapped_column(ForeignKey("agent_versions.id"), index=True)
    file_name: Mapped[str] = mapped_column(String(255))
    file_type: Mapped[str] = mapped_column(String(16))
    source_type: Mapped[str] = mapped_column(String(32), default="file", index=True)
    usage_mode: Mapped[str] = mapped_column(String(32), default="prompt_context", index=True)
    content_text: Mapped[str] = mapped_column(Text)
    content_ref_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    content_path: Mapped[str] = mapped_column(String(500), default="")
    checksum: Mapped[str] = mapped_column(String(64), index=True)
    file_size: Mapped[int] = mapped_column(Integer)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    agent_version: Mapped[AgentVersion] = relationship(back_populates="prompt_assets")


class DocumentRevision(Base):
    __tablename__ = "document_revisions"
    document_meta: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    agent_id: Mapped[str] = mapped_column(ForeignKey("agents.id", ondelete="CASCADE"), index=True)
    version_number: Mapped[int] = mapped_column(Integer)
    file_name: Mapped[str] = mapped_column(String(255))
    usage_mode: Mapped[str] = mapped_column(String(32))
    action: Mapped[str] = mapped_column(String(32))
    actor: Mapped[str] = mapped_column(String(255))
    note: Mapped[str] = mapped_column(String(500))
    checksum: Mapped[str] = mapped_column(String(64))
    content_path: Mapped[str] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PublishRequest(Base):
    __tablename__ = "publish_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    agent_id: Mapped[str] = mapped_column(ForeignKey("agents.id"), index=True)
    agent_version_id: Mapped[str] = mapped_column(ForeignKey("agent_versions.id"), index=True)
    status: Mapped[str] = mapped_column(String(32), default="pending", index=True)
    requested_by: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    reviewed_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    review_comment: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
