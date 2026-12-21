from __future__ import annotations

import operator
from typing import Annotated, Any, TypedDict


class RuntimeAgent(TypedDict):
    agent_id: str
    version_id: str
    name: str
    short_description: str
    long_description: str
    system_prompt: str
    prompt_assets: list[str]
    search_mode: str
    document_revision: str
    has_rag_documents: bool | None
    model_provider: str
    model_name: str
    temperature: float
    max_output_tokens: int
    effective_model_provider: str | None
    effective_model_name: str | None
    effective_temperature: float | None
    effective_max_output_tokens: int | None
    effective_base_url: str
    effective_api_key_env_name: str
    effective_api_key_value: str
    runtime_model_profile_id: str | None
    runtime_model_profile_name: str | None
    model_override_applied: bool
    model_override_reason: str
    tools: list["RuntimeTool"]


class RuntimeTool(TypedDict):
    id: str
    name: str
    description: str
    tool_type: str
    execution_strategy: str
    group_name: str
    script_code: str
    timeout_seconds: int
    input_schema_json: dict
    package_names: list[str]


class WorkerResult(TypedDict):
    agent_version_id: str
    agent_name: str
    central_task: str
    output: str
    tool_results: list[dict]
    tool_selection: dict
    model_config: dict
    execution_engine: str
    insufficient_evidence: bool
    evidence: list[dict]
    application_outputs: dict
    agent_loop_fallback_reason: str
    harness_decisions: list[dict]
    task_events: list[dict]
    permission_decisions: list[dict]


class CentralTask(TypedDict):
    task_id: str
    agent_version_id: str
    agent_name: str
    question: str
    order: int
    reason: str


class ConversationMessage(TypedDict):
    role: str
    content: str


class RuntimeState(TypedDict, total=False):
    run_id: str
    user_id: str
    input_message: str
    conversation_history: list[ConversationMessage]
    runtime_settings: dict[str, Any]
    execution_mode: str
    selected_agent_versions: list[RuntimeAgent]
    agent_contracts: dict[str, dict]
    plan: list[CentralTask]
    router_decision: list[str]
    template_reason: str
    execution_strategy: str
    planner_raw_output: str
    planner_fallback_reason: str
    sequential_index: int
    worker_results: Annotated[list[WorkerResult], operator.add]
    harness_decisions: Annotated[list[dict], operator.add]
    task_events: Annotated[list[dict], operator.add]
    permission_decisions: Annotated[list[dict], operator.add]
    synthesis_verification: dict
    # debate 모드 전용. worker_results 스키마를 건드리지 않고 비평 라운드 결과만 따로 보관한다.
    debate_critiques: list[dict]
    final_answer: str
    guardrail_reports: Annotated[list[dict], operator.add]
    errors: Annotated[list[str], operator.add]
