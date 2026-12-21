from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

MAX_COMBO_AGENTS = 10
MAX_RECIPIENTS = 20


class SharedComboShare(BaseModel):
    """team 공유 대상. 둘 다 비어 있으면 공유가 모두 해제된다."""

    recipient_emails: list[str] = Field(default_factory=list, max_length=MAX_RECIPIENTS)
    share_department: bool = False


class SharedComboCreate(BaseModel):
    name: str = Field(min_length=1, max_length=30)
    version_ids: list[str] = Field(min_length=1, max_length=MAX_COMBO_AGENTS)
    share: SharedComboShare | None = None


class SharedComboItemRead(BaseModel):
    agent_id: str | None = None
    version_id: str | None = None
    name: str | None = None
    version_number: int | None = None
    # available: 그대로 사용 가능, updated: 새 게시 버전으로 대체됨, unavailable: 사용할 수 없음
    status: Literal["available", "updated", "unavailable"]
    note: str = ""


class SharedComboRecipientRead(BaseModel):
    user_id: str
    email: str
    display_name: str
    status: str


class SharedComboRead(BaseModel):
    id: str
    name: str
    scope: Literal["personal", "team"]
    is_owner: bool
    owner_display_name: str
    items: list[SharedComboItemRead]
    available_count: int
    # 아래 공유 정보는 소유자에게만 채워진다.
    recipients: list[SharedComboRecipientRead] = Field(default_factory=list)
    shared_with_department: str | None = None
    created_at: datetime
    updated_at: datetime
