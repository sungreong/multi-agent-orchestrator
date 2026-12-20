from __future__ import annotations

from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.user import new_id, utcnow


class SharedCombo(Base):
    """서버에 저장된 에이전트 조합. scope=personal 은 소유자 전용, team 은 명시적 수신자에게 공유."""

    __tablename__ = "shared_combos"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    owner_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    scope: Mapped[str] = mapped_column(String(16), default="personal", index=True)
    # 순서가 있는 [{"agent_id": str, "version_id": str}] 스냅샷
    items_json: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    recipients: Mapped[list[SharedComboRecipient]] = relationship(
        back_populates="combo", cascade="all, delete-orphan"
    )


class SharedComboRecipient(Base):
    """공유 수신자. recipient_user_id(등록 이메일 지정) 또는 department(서버 관리 부서) 중 하나만 채운다."""

    __tablename__ = "shared_combo_recipients"
    __table_args__ = (
        UniqueConstraint("combo_id", "recipient_user_id", name="uq_shared_combo_recipient_user"),
        UniqueConstraint("combo_id", "department_key", name="uq_shared_combo_recipient_department"),
        Index("ix_shared_combo_recipients_department_key", "department_key"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    combo_id: Mapped[str] = mapped_column(ForeignKey("shared_combos.id"), index=True)
    recipient_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id"), nullable=True, index=True
    )
    # 소문자/공백 정규화된 부서 키. 부서 공유일 때만 값이 있다.
    department_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    combo: Mapped[SharedCombo] = relationship(back_populates="recipients")
