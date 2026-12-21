from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.common import OrmModel
from app.schemas.tool import ToolSummary

DEFAULT_EXAMPLE_QUESTION = "이 에이전트가 잘 동작하는지 대표 질문으로 확인해줘."


def normalize_example_questions(value: list[str] | None) -> list[str]:
    items: list[str] = []
    for raw in value or []:
        text = raw.strip()
        if not text or text in items:
            continue
        if len(text) > 300:
            raise ValueError("대표 예시 질문은 300자 이하여야 합니다.")
        items.append(text)
        if len(items) > 3:
            raise ValueError("대표 예시 질문은 최대 3개까지 등록할 수 있습니다.")
    if not items:
        raise ValueError("대표 예시 질문은 최소 1개가 필요합니다.")
    return items


SearchMode = Literal["auto", "quick", "exact", "deep"]


class AgentCreate(BaseModel):
    search_mode: SearchMode = "auto"
    name: str = Field(min_length=2, max_length=255)
    short_description: str = Field(default="", max_length=500)
    long_description: str = ""
    system_prompt: str = Field(default="", max_length=100000)
    model_provider: str = "fake"
    model_name: str = "fake-deterministic"
    temperature: float = Field(default=0.2, ge=0, le=2)
    max_output_tokens: int = Field(default=800, ge=1, le=32000)
    tool_ids: list[str] = Field(default_factory=list, max_length=5)
    example_questions: list[str] = Field(default_factory=lambda: [DEFAULT_EXAMPLE_QUESTION], max_length=3)

    @field_validator("example_questions")
    @classmethod
    def validate_example_questions(cls, value: list[str] | None) -> list[str]:
        return normalize_example_questions(value)


class AgentCloneRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=255)
    source_version_id: str | None = None
    include_documents: bool = False


class AgentDraftFromVersionRequest(BaseModel):
    source_version_id: str | None = None


class AgentDraftRestoreRequest(BaseModel):
    source_version_id: str = Field(min_length=1)


class AgentDraftUpdate(BaseModel):
    search_mode: SearchMode | None = None
    name: str | None = Field(default=None, min_length=2, max_length=255)
    short_description: str | None = Field(default=None, max_length=500)
    long_description: str | None = None
    system_prompt: str | None = Field(default=None, max_length=100000)
    model_provider: str | None = None
    model_name: str | None = None
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_output_tokens: int | None = Field(default=None, ge=1, le=32000)
    tool_ids: list[str] | None = Field(default=None, max_length=5)
    example_questions: list[str] | None = Field(default=None, max_length=3)

    @field_validator("example_questions")
    @classmethod
    def validate_example_questions(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return value
        return normalize_example_questions(value)


class DocumentLabels(BaseModel):
    version_tag: str = Field(default="", max_length=50)
    keywords: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("version_tag")
    @classmethod
    def clean_tag(cls, value):
        return value.strip()

    @field_validator("keywords")
    @classmethod
    def clean_keywords(cls, values):
        unique = {}
        for value in values:
            term = value.strip()
            if len(term) > 40:
                raise ValueError("키워드는 각각 40자까지 입력하세요.")
            if term:
                unique.setdefault(term.casefold(), term)
        return list(unique.values())


class PromptAssetRead(OrmModel):
    document_meta: dict = Field(default_factory=dict)
    id: str
    file_name: str
    file_type: str
    source_type: str = "file"
    usage_mode: str = "prompt_context"
    content_text: str
    content_ref_id: str | None = None
    content_path: str = ""
    file_size: int
    checksum: str
    sort_order: int
    created_at: datetime


class AgentVersionRead(OrmModel):
    id: str
    agent_id: str
    version_number: int
    lifecycle_status: str
    system_prompt: str
    system_prompt_ref_id: str | None = None
    system_prompt_path: str = ""
    model_provider: str
    model_name: str
    temperature: float
    max_output_tokens: int
    runtime_config_json: dict = Field(default_factory=dict)
    example_questions: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    prompt_assets: list[PromptAssetRead] = Field(default_factory=list)
    tools: list[ToolSummary] = Field(default_factory=list)


class AgentRead(OrmModel):
    id: str
    owner_user_id: str
    name: str
    short_description: str
    long_description: str
    visibility: str
    status: str
    current_published_version_id: str | None
    created_at: datetime
    updated_at: datetime
    versions: list[AgentVersionRead] = Field(default_factory=list)


class AgentCard(BaseModel):
    agent_id: str
    version_id: str
    name: str
    short_description: str
    long_description: str
    creator_department: str | None
    version_number: int
    model_name: str
    usage_count: int = 0
    published_at: datetime | None = None
    source: str | None = None
    lifecycle_status: str | None = None
    visibility: str | None = None
    status: str | None = None


class CompiledPromptPreview(BaseModel):
    agent_id: str
    version_id: str
    compiled_prompt: str
    character_count: int
    prompt_asset_count: int


class DocumentManifestItem(BaseModel):
    expected_revision: str | None = None
    file_name: str
    checksum: str
    usage_mode: str


class DocumentEdit(BaseModel):
    labels: DocumentLabels | None = None
    expected_revision: str | None = None
    version_id: str
    asset_id: str | None = None
    checksum: str | None = None
    usage_mode: str | None = None
    content: str = Field(default="", max_length=500000)
    note: str = Field(default="", max_length=500)
    reason: str = Field(default="", max_length=500)
    revision_id: int | None = Field(default=None, ge=1)


class PublishRequestCreate(BaseModel):
    expected_draft_id: str | None = None
    expected_published_id: str | None = None
    documents: list[DocumentManifestItem] | None = None
    note: str = Field(default="", max_length=500)


class TestRunRequest(BaseModel):
    input_message: str = Field(min_length=1, max_length=8000)
    version_id: str | None = None
    tool_ids: list[str] | None = Field(default=None, max_length=10)


class RagSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=8000)
    version_id: str | None = None
    top_k: int = Field(default=4, ge=1, le=20)
    prompt_asset_ids: list[str] = Field(default_factory=list, max_length=500)


class RagSearchMatch(BaseModel):
    prompt_asset_id: str
    file_name: str
    chunk_index: int
    score: float
    content: str


class RagSearchResponse(BaseModel):
    agent_id: str
    version_id: str
    query: str
    top_k: int
    matches: list[RagSearchMatch]


class GrepSearchRequest(BaseModel):
    offset: int = Field(default=0, ge=0, le=10000000)
    query: str = Field(min_length=1, max_length=1000)
    version_id: str | None = None
    prompt_asset_ids: list[str] = Field(default_factory=list, max_length=500)
    context_mode: str = Field(default="section", max_length=32)
    match_mode: str = Field(default="any", max_length=16)
    context_lines: int = Field(default=4, ge=0, le=30)
    max_results: int = Field(default=8, ge=1, le=20)


class GrepSearchMatch(BaseModel):
    prompt_asset_id: str
    file_name: str
    file_path: str
    start_line: int
    end_line: int
    heading_path: list[str]
    matched_lines: list[dict[str, str | int]]
    matched_keywords: list[str]
    excerpt: str


class GrepSearchResponse(BaseModel):
    next_offset: int | None = None
    agent_id: str
    version_id: str
    query: str
    keywords: list[str]
    matches: list[GrepSearchMatch]


class PromptAssetTextCreate(BaseModel):
    labels: DocumentLabels | None = None
    title: str = Field(default="context.md", min_length=1, max_length=255)
    content: str = Field(min_length=1, max_length=500000)
    file_type: str = "md"
    usage_mode: str = "rag"


class PromptAssetModeUpdate(BaseModel):
    usage_mode: str


class RagIndexStatus(BaseModel):
    agent_id: str
    version_id: str
    chunk_count: int
