from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel

from app.schemas.agent import AgentRead
from app.schemas.common import OrmModel


class GuardrailReportRead(OrmModel):
    id: str
    target_type: str
    target_id: str
    risk_level: str
    is_blocking: bool
    checks_json: list[dict]
    created_at: datetime


class PublishRequestRead(OrmModel):
    id: str
    agent_id: str
    agent_version_id: str
    status: str
    requested_by: str
    reviewed_by: str | None
    review_comment: str
    created_at: datetime
    reviewed_at: datetime | None


class PublishRequestDetail(BaseModel):
    request: PublishRequestRead
    agent: AgentRead
    guardrail_reports: list[GuardrailReportRead]


class ReviewRequest(BaseModel):
    comment: str = ""


class AgentToolDbRow(BaseModel):
    tool_id: str
    name: str
    status: str
    sort_order: int


class PromptAssetDbRow(BaseModel):
    id: str
    file_name: str
    file_type: str
    source_type: str = "file"
    usage_mode: str = "prompt_context"
    content_ref_id: str | None
    content_path: str
    content_preview: str
    file_size: int
    sort_order: int


class AgentVersionDbRow(BaseModel):
    id: str
    version_number: int
    lifecycle_status: str
    model_provider: str
    model_name: str
    temperature: float
    max_output_tokens: int
    system_prompt_ref_id: str | None
    system_prompt_path: str
    system_prompt_preview: str
    prompt_assets: list[PromptAssetDbRow]
    tools: list[AgentToolDbRow]


class AgentDbRow(BaseModel):
    id: str
    owner_user_id: str
    name: str
    visibility: str
    status: str
    current_published_version_id: str | None
    versions: list[AgentVersionDbRow]
