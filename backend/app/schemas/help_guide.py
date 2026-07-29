from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.schemas.common import OrmModel


class HelpGuideRead(OrmModel):
    guide_key: str
    surface: str
    category: str
    title: str
    body: str
    examples_json: list[str] = []
    status: str
    updated_by_user_id: str | None = None
    created_at: datetime
    updated_at: datetime


class HelpGuideUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=255)
    body: str | None = Field(default=None, min_length=1, max_length=4000)
    examples_json: list[str] | None = Field(default=None, max_length=5)
    status: str | None = Field(default=None, pattern="^(active|inactive)$")

    @field_validator("examples_json")
    @classmethod
    def normalize_examples(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return [item.strip() for item in value if item.strip()][:5]
