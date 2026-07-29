from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.common import OrmModel


class ModelProfileRead(OrmModel):
    id: str
    model_type: str = "chat"
    name: str
    provider: str
    model_name: str
    base_url: str
    api_key_env_name: str
    has_api_key: bool = False
    status: str
    is_active: bool
    temperature: float | None
    max_output_tokens: int | None
    rag_chunk_chars: int | None = None
    rag_chunk_overlap_chars: int | None = None
    rag_top_k: int | None = None
    created_by_user_id: str
    updated_by_user_id: str | None
    created_at: datetime
    updated_at: datetime


class ModelProfileOptionRead(OrmModel):
    id: str
    model_type: str = "chat"
    name: str
    provider: str
    model_name: str
    is_active: bool
    temperature: float | None
    max_output_tokens: int | None
    rag_chunk_chars: int | None = None
    rag_chunk_overlap_chars: int | None = None
    rag_top_k: int | None = None


class ModelProfileCreate(BaseModel):
    model_type: str = Field(default="chat", min_length=2, max_length=32)
    name: str = Field(min_length=2, max_length=255)
    provider: str = Field(min_length=2, max_length=64)
    model_name: str = Field(min_length=1, max_length=255)
    base_url: str = Field(default="", max_length=500)
    api_key_env_name: str = Field(default="", max_length=100)
    api_key_value: str = Field(default="", max_length=1000)
    status: str = "active"
    is_active: bool = False
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_output_tokens: int | None = Field(default=None, ge=1, le=32000)
    rag_chunk_chars: int | None = Field(default=None, ge=200, le=8000)
    rag_chunk_overlap_chars: int | None = Field(default=None, ge=0, le=4000)
    rag_top_k: int | None = Field(default=None, ge=1, le=20)


class ModelProfileUpdate(BaseModel):
    model_type: str | None = Field(default=None, min_length=2, max_length=32)
    name: str | None = Field(default=None, min_length=2, max_length=255)
    provider: str | None = Field(default=None, min_length=2, max_length=64)
    model_name: str | None = Field(default=None, min_length=1, max_length=255)
    base_url: str | None = Field(default=None, max_length=500)
    api_key_env_name: str | None = Field(default=None, max_length=100)
    api_key_value: str | None = Field(default=None, max_length=1000)
    status: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_output_tokens: int | None = Field(default=None, ge=1, le=32000)
    rag_chunk_chars: int | None = Field(default=None, ge=200, le=8000)
    rag_chunk_overlap_chars: int | None = Field(default=None, ge=0, le=4000)
    rag_top_k: int | None = Field(default=None, ge=1, le=20)


class ModelProfileTestRequest(ModelProfileCreate):
    profile_id: str | None = None
    input_message: str = Field(default="모델 연결 상태를 한 문장으로 확인해줘.", min_length=1, max_length=1000)


class ModelProfileTestRead(BaseModel):
    ok: bool
    model_type: str
    provider: str
    model_name: str
    credential_source: str
    elapsed_ms: int
    output: str = ""
    error: str = ""
