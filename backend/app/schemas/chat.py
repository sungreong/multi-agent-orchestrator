from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.agent import AgentCard
from app.schemas.common import OrmModel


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
    metadata_json: dict = Field(default_factory=dict)
    rag_references: list[dict] = Field(default_factory=list)
    created_at: datetime


class RunStreamRequest(BaseModel):
    input_message: str = Field(min_length=1, max_length=8000)
    selected_agent_version_ids: list[str] = Field(min_length=1, max_length=5)
    execution_mode: str = "all_selected_multi_agent"


class UnifiedRunStreamRequest(BaseModel):
    input_message: str = Field(min_length=1, max_length=8000)
    session_id: str | None = None
    selected_agent_ids: list[str] = Field(default_factory=list, max_length=5)
    selected_agent_version_ids: list[str] = Field(default_factory=list, max_length=5)
    execution_mode: str = "all_selected_multi_agent"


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
    metadata_json: dict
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
    snapshot_json: dict


class RunTrace(BaseModel):
    run: AgentRunRead
    agents: list[AgentRunAgentRead]
    steps: list[AgentRunStepRead]
