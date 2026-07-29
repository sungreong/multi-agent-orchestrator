from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.schemas.common import OrmModel

ToolExecutionStrategy = Literal["sandbox", "host_context", "hybrid"]


class ToolSummary(OrmModel):
    id: str
    name: str
    description: str
    tool_type: str
    execution_strategy: ToolExecutionStrategy = "sandbox"
    group_name: str = "기본"
    status: str
    version_number: int = 1
    timeout_seconds: int
    package_names: list[str] = Field(default_factory=list)


class ToolSavedTestCase(BaseModel):
    id: str = Field(default="", max_length=80)
    name: str = Field(default="기본 케이스", max_length=120)
    input_message: str = Field(default="", max_length=8000)
    payload: dict[str, Any] = Field(default_factory=dict)


class ToolRead(ToolSummary):
    script_code: str
    input_schema_json: dict[str, Any]
    test_cases_json: list[ToolSavedTestCase] = Field(default_factory=list)
    created_by_user_id: str
    updated_by_user_id: str | None
    created_at: datetime
    updated_at: datetime


class ToolCreate(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    description: str = ""
    tool_type: str = Field(default="python", min_length=1, max_length=32)
    execution_strategy: ToolExecutionStrategy | None = None
    group_name: str = Field(default="기본", max_length=120)
    script_code: str = Field(min_length=1, max_length=8000)
    input_schema_json: dict[str, Any] = Field(default_factory=dict)
    package_names: list[str] = Field(default_factory=list, max_length=8)
    test_cases_json: list[ToolSavedTestCase] = Field(default_factory=list, max_length=20)
    timeout_seconds: int = Field(default=3, ge=1, le=10)
    status: str = "active"


class ToolUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=255)
    description: str | None = None
    tool_type: str | None = Field(default=None, min_length=1, max_length=32)
    execution_strategy: ToolExecutionStrategy | None = None
    group_name: str | None = Field(default=None, max_length=120)
    script_code: str | None = Field(default=None, min_length=1, max_length=8000)
    input_schema_json: dict[str, Any] | None = None
    package_names: list[str] | None = Field(default=None, max_length=8)
    test_cases_json: list[ToolSavedTestCase] | None = Field(default=None, max_length=20)
    timeout_seconds: int | None = Field(default=None, ge=1, le=10)
    status: str | None = None


class ToolTestRequest(BaseModel):
    input_message: str = Field(default="", max_length=8000)
    payload: dict[str, Any] = Field(default_factory=dict)


class ToolScriptValidationRequest(BaseModel):
    script_code: str = Field(min_length=1, max_length=8000)
    package_names: list[str] = Field(default_factory=list, max_length=8)


class ToolScriptValidationResult(BaseModel):
    ok: bool
    message: str
    error: str = ""
    details: dict[str, Any] = Field(default_factory=dict)


class ToolRuntimeInfo(BaseModel):
    entrypoint: str
    imports_allowed: bool
    packages: list[str]
    package_options: list[str]
    builtins: list[str]
    forbidden_names: list[str]
    constraints: list[str]
    development_guide: list[dict[str, Any]] = Field(default_factory=list)
    sandbox_guide: dict[str, Any] = Field(default_factory=dict)
    execution_strategies: list[dict[str, str]] = Field(default_factory=list)
    tool_type_options: list[dict[str, Any]] = Field(default_factory=list)
    package_status_options: list[dict[str, str]] = Field(default_factory=list)
    reference_url: str


class ToolTestResult(BaseModel):
    ok: bool
    output_text: str
    result: Any = None
    error: str = ""
    elapsed_ms: int
    execution_backend: str = "local"
    runtime_metadata: dict[str, Any] = Field(default_factory=dict)


class ToolExecutionBackendHealth(BaseModel):
    ok: bool
    tool_execution_backend: str
    tool_test_execution_backend: str
    opensandbox_configured: bool
    opensandbox_tool_image: str
    opensandbox_network_policy: str


class ToolExecutionSmokeRequest(BaseModel):
    execution_backend: Literal["local", "opensandbox"] | None = None
    opensandbox_tool_image: str | None = Field(default=None, min_length=1, max_length=200)
    opensandbox_cpu: str | None = Field(default=None, min_length=1, max_length=32)
    opensandbox_memory: str | None = Field(default=None, min_length=1, max_length=32)
    opensandbox_timeout_pad_seconds: int | None = Field(default=None, ge=0, le=120)
    opensandbox_network_policy: Literal["deny_all", "allow_configured"] | None = None


class AgentToolAssignment(BaseModel):
    tool_ids: list[str] = Field(default_factory=list, max_length=10)
