from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.schemas.agent import AgentCard
from app.schemas.common import OrmModel, PublicMetadata


class ChatSessionCreate(BaseModel):
    title: str = "New chat"


class ChatSessionBulkDelete(BaseModel):
    session_ids: list[str] = Field(default_factory=list, max_length=200)
    delete_all: bool = False


class ChatSessionBulkDeleteRead(BaseModel):
    message: str
    deleted_count: int
    deleted_session_ids: list[str] = Field(default_factory=list)


class ChatSessionRead(OrmModel):
    id: str
    owner_user_id: str
    title: str
    selected_agents: list[AgentCard] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class ChatSessionAgentNotice(BaseModel):
    type: str
    agent_id: str | None = None
    previous_version_id: str | None = None
    current_version_id: str | None = None
    name: str
    message: str


class ChatSessionAgentsRead(BaseModel):
    selected_agents: list[AgentCard] = Field(default_factory=list)
    notices: list[ChatSessionAgentNotice] = Field(default_factory=list)


class ChatMessageRead(OrmModel):
    id: str
    session_id: str
    role: str
    content: str
    run_id: str | None
    metadata_json: PublicMetadata = Field(default_factory=dict)
    rag_references: list[dict] = Field(default_factory=list)
    created_at: datetime


class RunOptions(BaseModel):
    execution_mode: Literal[
        "single_agent", "all_selected_multi_agent", "auto", "parallel", "sequential",
        "compare_mode", "debate", "synthesize", "majority_vote", "judge", "refine",
        "auto_graph", "research_write", "draft_review", "review_write",
    ] = "all_selected_multi_agent"
    timeout_seconds: int = Field(default=180, ge=5, le=900)
    run_max_output_tokens: int | None = Field(default=None, ge=1, le=1_000_000)
    output_usd_per_million: float | None = Field(default=None, gt=0, le=1_000_000)
    max_output_usd: float | None = Field(default=None, gt=0, le=10_000)

    @model_validator(mode="after")
    def validate_price(self):
        if self.max_output_usd and not self.output_usd_per_million:
            raise ValueError("An output token price is required for a cost limit")
        return self


class AgentAssignment(BaseModel):
    version_id: str = Field(min_length=1, max_length=64)
    task: str = Field(default="", max_length=400)


class AssignedRunOptions(RunOptions):
    selected_agent_version_ids: list[str] = Field(default_factory=list, max_length=5)
    agent_assignments: list[AgentAssignment] = Field(default_factory=list, max_length=5)

    @model_validator(mode="after")
    def validate_assignments(self):
        if self.agent_assignments:
            ids = [row.version_id for row in self.agent_assignments]
            if self.execution_mode not in {"sequential", "parallel", "compare_mode", "debate", "synthesize", "majority_vote", "judge", "refine"}:
                raise ValueError("직접 분담은 전체 참여 방식에서 사용할 수 있습니다.")
            if len(set(ids)) < 2 or len(set(ids)) != len(ids) or sorted(ids) != sorted(self.selected_agent_version_ids):
                raise ValueError("선택한 에이전트마다 한 번씩 업무를 지정하세요.")
        return self


class RunStreamRequest(AssignedRunOptions):
    input_message: str = Field(min_length=1, max_length=8000)
    selected_agent_version_ids: list[str] = Field(min_length=1, max_length=5)


class UnifiedRunStreamRequest(AssignedRunOptions):
    input_message: str = Field(min_length=1, max_length=8000)
    session_id: str | None = None
    selected_agent_ids: list[str] = Field(default_factory=list, max_length=5)


class AgentRunRead(OrmModel):
    id: str
    session_id: str | None
    user_id: str
    status: str
    input_message: str
    final_answer: str
    execution_mode: str
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None


class AgentRunStepRead(OrmModel):
    id: str
    run_id: str
    step_type: str
    agent_version_id: str | None
    status: str
    input_preview: str
    output_text: str
    metadata_json: PublicMetadata
    latency_ms: int
    error_code: str | None
    error_message: str | None
    created_at: datetime


class AgentRunAgentRead(OrmModel):
    id: str
    run_id: str
    agent_version_id: str
    selected_by_user: bool
    routed: bool
    execution_order: int
    status: str
    snapshot_json: PublicMetadata


class RunTrace(BaseModel):
    run: AgentRunRead
    agents: list[AgentRunAgentRead]
    steps: list[AgentRunStepRead]
