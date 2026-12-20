from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class RuntimeTool(BaseModel):
    id: str
    name: str
    description: str = ""
    tool_type: str = "python"
    execution_strategy: str = "sandbox"
    group_name: str = "기본"
    script_code: str
    timeout_seconds: int
    input_schema_json: dict = {}
    package_names: list[str] = []


class ChatHistoryMessage(BaseModel):
    role: str
    content: str


class RuntimeAgentVersion(BaseModel):
    agent_id: str
    version_id: str
    name: str
    short_description: str = ""
    long_description: str = ""
    system_prompt: str
    model_provider: str
    model_name: str
    temperature: float
    max_output_tokens: int
    effective_model_provider: str | None = None
    effective_model_name: str | None = None
    effective_temperature: float | None = None
    effective_max_output_tokens: int | None = None
    effective_base_url: str = ""
    effective_api_key_env_name: str = ""
    effective_api_key_value: str = ""
    runtime_model_profile_id: str | None = None
    runtime_model_profile_name: str | None = None
    model_override_applied: bool = False
    model_override_reason: str = "no_active_profile"
    prompt_assets: list[str] = []
    search_mode: str = "auto"
    document_revision: str = ""
    has_rag_documents: bool | None = None
    tools: list[RuntimeTool] = []


class RuntimeRunRequest(BaseModel):
    run_id: str
    user_id: str
    input_message: str = Field(min_length=1)
    execution_mode: str = "all_selected_multi_agent"
    selected_agent_versions: list[RuntimeAgentVersion]
    conversation_history: list[ChatHistoryMessage] = []
    runtime_settings: dict[str, Any] = {}
