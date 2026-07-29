from __future__ import annotations

import ast
import hashlib
import json
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.config import get_settings
from app.core.errors import ApiError
from app.models.agent import AgentVersion, PromptAsset
from app.models.tool import AgentVersionTool, Tool
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.system_setting import RuntimeSettingsRead
from app.schemas.tool import (
    AgentToolAssignment,
    ToolCreate,
    ToolExecutionSmokeRequest,
    ToolSavedTestCase,
    ToolTestRequest,
    ToolUpdate,
)
from app.services.audit_service import write_audit
from app.services.builtin_tools import (
    REQUIRED_RAG_DOCUMENT_TOOL_NAMES,
    RAG_TOOL_NAME as RAG_TOOL_NAME,
    TOOL_EXECUTION_STRATEGIES,
    TOOL_EXECUTION_STRATEGY_HOST_CONTEXT,
    default_tool_execution_strategy,
    is_contextual_tool_type,
)
from app.services.tool_script_policy import (
    ALLOWED_MODULE_IMPORTS,
    BLOCKED_PACKAGE_IMPORTS,
    root_package_name,
)
from app.services.system_settings_service import SystemSettingsService
from app.services.tool_payload import build_tool_payload
from app.services.tool_runner import (
    FORBIDDEN_NAMES,
    SAFE_BUILTIN_NAMES,
    OpenSandboxRunnerConfig,
    ScriptToolRunner,
    ToolScriptError,
    available_tool_package_names,
    normalize_tool_package_names,
)
from app.services.tool_static_analysis import run_pyright_diagnostics


class ToolService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.runner = ScriptToolRunner()

    async def list_tools(self, *, active_only: bool = False) -> list[Tool]:
        stmt = select(Tool).order_by(Tool.updated_at.desc())
        if active_only:
            stmt = stmt.where(Tool.status == "active")
        else:
            stmt = stmt.where(Tool.status != "deleted")
        return list((await self.session.scalars(stmt)).all())

    async def create_tool(self, admin: User, payload: ToolCreate, request_id: str) -> Tool:
        self._require_admin(admin)
        self._validate_status(payload.status)
        tool_type = self._normalize_tool_type(payload.tool_type)
        execution_strategy = self._normalize_execution_strategy(
            payload.execution_strategy,
            tool_type=tool_type,
        )
        package_names = self._normalize_package_names(payload.package_names)
        script_details = await self._validate_script(payload.script_code, package_names)
        tool = Tool(
            name=payload.name,
            description=payload.description,
            tool_type=tool_type,
            execution_strategy=execution_strategy,
            group_name=self._normalize_group_name(payload.group_name),
            script_code=payload.script_code,
            input_schema_json=self._input_schema_for_save(payload.input_schema_json, script_details),
            package_names=package_names,
            test_cases_json=self._normalize_test_cases(payload.test_cases_json),
            timeout_seconds=payload.timeout_seconds,
            status=payload.status,
            created_by_user_id=admin.id,
            updated_by_user_id=admin.id,
        )
        self.session.add(tool)
        await self.session.flush()
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="tool.created",
            entity_type="tool",
            entity_id=tool.id,
            request_id=request_id,
            metadata={"after": self._snapshot(tool)},
        )
        await self.session.commit()
        return tool

    async def update_tool(self, admin: User, tool_id: str, payload: ToolUpdate, request_id: str) -> Tool:
        self._require_admin(admin)
        tool = await self._get_tool(tool_id)
        before = self._snapshot(tool)
        updates = payload.model_dump(exclude_unset=True)
        if "status" in updates:
            self._validate_status(updates["status"])
        if "tool_type" in updates:
            updates["tool_type"] = self._normalize_tool_type(updates["tool_type"])
        if "tool_type" in updates or "execution_strategy" in updates:
            next_tool_type = updates.get("tool_type", tool.tool_type)
            next_strategy = updates.get("execution_strategy") if "execution_strategy" in updates else None
            updates["execution_strategy"] = self._normalize_execution_strategy(
                next_strategy,
                tool_type=next_tool_type,
            )
        if "group_name" in updates:
            updates["group_name"] = self._normalize_group_name(updates["group_name"])
        if "package_names" in updates:
            updates["package_names"] = self._normalize_package_names(updates["package_names"])
        if "test_cases_json" in updates:
            updates["test_cases_json"] = self._normalize_test_cases(updates["test_cases_json"])
        script_details = None
        if "script_code" in updates or "package_names" in updates:
            next_script = updates.get("script_code", tool.script_code)
            next_package_names = updates.get("package_names", tool.package_names or [])
            script_details = await self._validate_script(next_script, next_package_names)
        if "script_code" in updates:
            if "input_schema_json" not in updates:
                updates["input_schema_json"] = self._input_schema_for_save({}, script_details)
        for field, value in updates.items():
            setattr(tool, field, value)
        if updates:
            tool.version_number += 1
        tool.updated_by_user_id = admin.id
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="tool.updated",
            entity_type="tool",
            entity_id=tool.id,
            request_id=request_id,
            metadata={
                "before": before,
                "after": self._snapshot(tool),
                "changed_fields": sorted(updates.keys()),
            },
        )
        await self.session.commit()
        return tool

    async def get_tool(self, admin: User, tool_id: str) -> Tool:
        self._require_admin(admin)
        return await self._get_tool(tool_id)

    async def delete_tool(self, admin: User, tool_id: str, request_id: str) -> Tool:
        self._require_admin(admin)
        tool = await self._get_tool(tool_id)
        before = self._snapshot(tool)
        tool.status = "deleted"
        tool.version_number += 1
        tool.updated_by_user_id = admin.id
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="tool.deleted",
            entity_type="tool",
            entity_id=tool.id,
            request_id=request_id,
            metadata={"before": before, "after": self._snapshot(tool), "changed_fields": ["status"]},
        )
        await self.session.commit()
        return tool

    async def test_tool(self, admin: User, tool_id: str, payload: ToolTestRequest) -> dict[str, Any]:
        self._require_admin(admin)
        tool = await self._get_tool(tool_id)
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        return await self.run_tool(
            tool,
            {
                "input": payload.input_message,
                "input_message": payload.input_message,
                **payload.payload,
            },
            execution_backend=settings.tool_test_execution_backend,
            runtime_settings=settings,
        )

    async def execution_backend_health(self, admin: User) -> dict[str, Any]:
        self._require_admin(admin)
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        app_settings = get_settings()
        return {
            "ok": True,
            "tool_execution_backend": settings.tool_execution_backend,
            "tool_test_execution_backend": settings.tool_test_execution_backend,
            "opensandbox_configured": bool(app_settings.opensandbox_api_key.strip()),
            "opensandbox_tool_image": settings.opensandbox_tool_image,
            "opensandbox_network_policy": settings.opensandbox_network_policy,
        }

    async def smoke_test_execution_backend(
        self,
        admin: User,
        payload: ToolExecutionSmokeRequest,
    ) -> dict[str, Any]:
        self._require_admin(admin)
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        backend = payload.execution_backend or settings.tool_test_execution_backend
        sandbox_settings = settings.model_copy(
            update={
                key: value
                for key, value in {
                    "opensandbox_tool_image": payload.opensandbox_tool_image,
                    "opensandbox_cpu": payload.opensandbox_cpu,
                    "opensandbox_memory": payload.opensandbox_memory,
                    "opensandbox_timeout_pad_seconds": payload.opensandbox_timeout_pad_seconds,
                    "opensandbox_network_policy": payload.opensandbox_network_policy,
                }.items()
                if value is not None
            }
        )
        result = await self.runner.run(
            script_code=(
                "from langchain.tools import tool\n\n"
                "@tool('sandbox_smoke', description='Validate tool execution backend.')\n"
                "def sandbox_smoke(left: int, right: int) -> dict:\n"
                "    return {'sum': left + right}\n"
            ),
            payload={"left": 2, "right": 2},
            timeout_seconds=3,
            max_output_chars=settings.max_tool_output_chars,
            package_names=[],
            execution_backend=backend,
            opensandbox_config=self._opensandbox_config(sandbox_settings),
        )
        result["output_text"] = self._result_to_text(result)
        return result

    async def validate_tool_script(
        self,
        admin: User,
        script_code: str,
        package_names: list[str] | None = None,
    ) -> dict[str, Any]:
        self._require_admin(admin)
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        if len(script_code) > settings.max_tool_script_chars:
            diagnostic = {
                "severity": "error",
                "source": "python",
                "code": "tool.script_too_large",
                "message": "Tool script exceeds character limit",
            }
            return {
                "ok": False,
                "message": "코드 검사를 통과하지 못했습니다.",
                "error": "Tool script exceeds character limit",
                "details": {"max_tool_script_chars": settings.max_tool_script_chars, "diagnostics": [diagnostic]},
            }
        raw_package_names = package_names or []
        try:
            normalized_package_names = self._normalize_package_names(raw_package_names)
            details = self.runner.inspect(script_code, package_names=normalized_package_names)
        except (SyntaxError, ToolScriptError) as exc:
            diagnostic = self._script_diagnostic(exc)
            return {
                "ok": False,
                "message": "Python 코드 검사를 통과하지 못했습니다.",
                "error": diagnostic["message"],
                "details": {
                    "language": "python",
                    "diagnostics": [diagnostic],
                    "package_resolution": self._package_resolution_for_script(script_code, raw_package_names),
                },
            }
        diagnostics = run_pyright_diagnostics(script_code, package_names=available_tool_package_names())
        details = self._with_validation_guidance(script_code, details, normalized_package_names)
        error_diagnostics = [diagnostic for diagnostic in diagnostics if diagnostic.get("severity") == "error"]
        if error_diagnostics:
            return {
                "ok": False,
                "message": "Pyright 정적 검사를 통과하지 못했습니다.",
                "error": str(error_diagnostics[0].get("message") or "Pyright validation failed"),
                "details": {"language": "python", **details, "diagnostics": diagnostics},
            }
        details["language"] = "python"
        details["diagnostics"] = diagnostics
        return {
            "ok": True,
            "message": "Python AST, Pyright, LangChain 스타일 함수 계약을 통과했습니다.",
            "error": "",
            "details": details,
        }

    def tool_runtime_info(self, admin: User) -> dict[str, Any]:
        self._require_admin(admin)
        app_settings = get_settings()
        return {
            "entrypoint": "@tool 함수 시그니처 또는 legacy run(payload)",
            "imports_allowed": True,
            "packages": ["langchain.tools.tool (decorator shim)", "typing.Any", "typing.Literal"],
            "package_options": available_tool_package_names(),
            "builtins": SAFE_BUILTIN_NAMES,
            "forbidden_names": sorted(FORBIDDEN_NAMES),
            "constraints": [
                "신규 스크립트는 @tool 데코레이터를 붙인 하나의 함수와 타입 힌트를 정의합니다.",
                "LangChain tool decorator와 typing은 기본 허용하고, 그 외 import는 런타임 패키지 카탈로그에 있는 항목만 허용합니다.",
                "legacy run(payload)는 기존 도구 호환용으로만 지원합니다.",
                "테스트 payload의 키는 함수 파라미터명에 맞춰 keyword argument로 전달됩니다.",
                "반환값은 문자열 또는 JSON 직렬화 가능한 dict/list/number/bool이어야 합니다.",
            ],
            "execution_strategies": [
                {
                    "id": "sandbox",
                    "label": "Sandbox",
                    "summary": "Python script tools run through the configured local/OpenSandbox backend.",
                },
                {
                    "id": "host_context",
                    "label": "Host context",
                    "summary": "RAG/Grep document tools run in the host retrieval service and return bounded evidence.",
                },
                {
                    "id": "hybrid",
                    "label": "Hybrid",
                    "summary": "Dispatcher-selectable search tools can use host search or sandbox data access by policy.",
                },
            ],
            "tool_type_options": [
                {
                    "id": "python",
                    "label": "Python function",
                    "summary": "관리자가 작성한 @tool 함수 또는 legacy run(payload)를 sandbox/local backend에서 실행합니다.",
                    "allowed_strategies": ["sandbox", "hybrid"],
                    "default_strategy": "sandbox",
                },
                {
                    "id": "rag",
                    "label": "RAG document search",
                    "summary": "Agent 버전의 RAG 문서 인덱스를 host retrieval service에서 검색합니다.",
                    "allowed_strategies": ["host_context"],
                    "default_strategy": "host_context",
                },
                {
                    "id": "grep",
                    "label": "Markdown grep search",
                    "summary": "Agent 문서 원문을 host context에서 키워드/문맥 검색합니다.",
                    "allowed_strategies": ["host_context"],
                    "default_strategy": "host_context",
                },
            ],
            "package_status_options": [
                {"id": "available", "label": "사용 가능", "summary": "런타임 패키지 카탈로그에 있어 import 가능한 패키지입니다."},
                {"id": "unavailable", "label": "카탈로그 없음", "summary": "코드에서 import했지만 런타임 패키지 카탈로그에 없습니다."},
                {"id": "blocked", "label": "차단됨", "summary": "파일/프로세스/네트워크 등 sandbox 정책상 허용하지 않는 패키지입니다."},
            ],
            "development_guide": [
                {
                    "title": "1. 입력 계약 먼저 고정",
                    "summary": "함수 파라미터명이 곧 모델이 채워야 하는 schema key입니다.",
                    "items": [
                        "@tool 함수는 하나만 두고 모든 파라미터에 타입 힌트를 붙입니다.",
                        "description/docstring에는 언제 호출해야 하는지와 입력 의미를 짧게 씁니다.",
                        "payload 전체를 받는 run(payload)는 기존 호환용으로만 사용합니다.",
                    ],
                },
                {
                    "title": "2. 실행 환경을 작게 유지",
                    "summary": "툴 코드는 stateless 함수처럼 작성해야 sandbox 전환이 쉽습니다.",
                    "items": [
                        "파일, 네트워크, 환경변수에 의존하지 않는 순수 계산/변환을 우선합니다.",
                        "LangChain decorator 외 import는 런타임 패키지 카탈로그 항목만 사용하고 동적 import는 피합니다.",
                        "결과는 화면과 agent trace에 남을 수 있도록 작은 JSON으로 반환합니다.",
                    ],
                },
                {
                    "title": "3. 테스트 케이스로 호출 의도를 검증",
                    "summary": "저장 전 정상/빈 값/실패 가능 입력을 최소 2개 이상 실행합니다.",
                    "items": [
                        "input_message는 실제 사용자가 말할 문장에 가깝게 작성합니다.",
                        "payload JSON key가 함수 파라미터명과 일치하는지 확인합니다.",
                        "실패 케이스는 예외 대신 {'error': 'reason'}처럼 해석 가능한 값으로 반환합니다.",
                    ],
                },
                {
                    "title": "4. 운영 전환 기준 확인",
                    "summary": "로컬 subprocess와 OpenSandbox 모두 같은 stdout JSON 계약을 따라야 합니다.",
                    "items": [
                        "timeout과 max output limit 안에서 끝나도록 작성합니다.",
                        "패키지는 런타임 이미지에 사전 설치된 카탈로그 기준으로 관리합니다.",
                        "RAG/Grep처럼 agent 문서 context가 필요한 도구는 단독 테스트와 agent-context 테스트를 분리합니다.",
                    ],
                },
            ],
            "sandbox_guide": {
                "current_backend": app_settings.tool_execution_backend,
                "target_backend": "OpenSandbox self-host Docker/Kubernetes",
                "contract": "inspect()로 검증한 script_code와 payload를 sandbox 내부 python -I 실행에 전달하고 stdout JSON을 기존 ToolTestResult로 정규화합니다.",
                "rollout": [
                    "Admin 테스트와 실제 대화 Tool 실행 모두 tool_execution_backend/runtime setting 기준으로 검증",
                    "tool.completed 이벤트에 backend, sandbox_id, image, elapsed_ms 표시",
                    "네트워크 egress deny, resource limit, timeout, output limit을 통과한 Tool만 agent runtime에 적용",
                ],
                "references": [
                    {
                        "label": "LangChain tool schema",
                        "url": "https://docs.langchain.com/oss/python/langchain/tools",
                    },
                    {
                        "label": "OpenSandbox Python SDK",
                        "url": "https://github.com/alibaba/OpenSandbox/blob/main/sdks/sandbox/python/README.md",
                    },
                    {
                        "label": "OpenSandbox secure runtime",
                        "url": "https://github.com/alibaba/OpenSandbox/blob/main/docs/secure-container.md",
                    },
                ],
            },
            "reference_url": "https://docs.langchain.com/oss/python/langchain/tools",
        }

    async def run_tool(
        self,
        tool: Tool,
        payload: dict[str, Any],
        *,
        execution_backend: str | None = None,
        runtime_settings: RuntimeSettingsRead | None = None,
    ) -> dict[str, Any]:
        if is_contextual_tool_type(tool.tool_type):
            return {
                "ok": False,
                "result": None,
                "error": f"{tool.tool_type}_tool_requires_agent_version_context",
                "elapsed_ms": 0,
                "execution_backend": TOOL_EXECUTION_STRATEGY_HOST_CONTEXT,
                "runtime_metadata": {
                    "execution_strategy": self._normalize_execution_strategy(
                        getattr(tool, "execution_strategy", None),
                        tool_type=tool.tool_type,
                    )
                },
                "output_text": "",
            }
        settings = runtime_settings or await SystemSettingsService(self.session).get_runtime_settings()
        if tool.status != "active":
            return {"ok": False, "result": None, "error": "tool_inactive", "elapsed_ms": 0}
        validation_failure = self._script_runtime_validation_failure(tool)
        if validation_failure is not None:
            return validation_failure
        runtime_payload = build_tool_payload(
            input_message=self._input_message_from_payload(payload),
            agent_name=str(payload.get("agent_name") or ""),
            tool_name=tool.name,
            input_schema_json=tool.input_schema_json,
        )
        runtime_payload.update(payload)
        result = await self.runner.run(
            script_code=tool.script_code,
            payload=runtime_payload,
            timeout_seconds=tool.timeout_seconds,
            max_output_chars=settings.max_tool_output_chars,
            package_names=tool.package_names or [],
            execution_backend=execution_backend or settings.tool_execution_backend,
            opensandbox_config=self._opensandbox_config(settings),
        )
        result = self._with_execution_strategy_metadata(result, tool)
        result["output_text"] = self._result_to_text(result)
        return result

    async def assign_tools_to_agent_draft(
        self,
        user: User,
        agent_id: str,
        payload: AgentToolAssignment,
        request_id: str,
    ):
        repo = AgentRepository(self.session)
        agent = await repo.get_agent(agent_id)
        if agent is None:
            raise ApiError("not_found", "Agent not found", status.HTTP_404_NOT_FOUND)
        if user.role != "admin" and agent.owner_user_id != user.id:
            raise ApiError("forbidden", "You cannot update this agent", status.HTTP_403_FORBIDDEN)
        version = await repo.get_draft_version(agent.id)
        if version is None:
            raise ApiError("no_draft", "Agent does not have an editable draft")
        await self.replace_version_tools(user, version, payload.tool_ids, request_id, commit=False)
        updated_agent_id = agent.id
        await self.session.commit()
        return await repo.get_agent(updated_agent_id) or agent

    async def replace_version_tools(
        self,
        actor: User,
        version: AgentVersion,
        tool_ids: list[str],
        request_id: str,
        *,
        commit: bool,
    ) -> None:
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        if len(tool_ids) != len(set(tool_ids)):
            raise ApiError("duplicate_tools", "Duplicate tools are not allowed")
        tool_ids = await self.with_required_document_tool_ids(version, tool_ids)
        if len(tool_ids) > settings.max_tools_per_agent:
            raise ApiError("too_many_tools", "Too many tools selected")
        tools = await self._load_active_tools(tool_ids)
        await self.session.execute(
            delete(AgentVersionTool).where(AgentVersionTool.agent_version_id == version.id)
        )
        for index, tool_id in enumerate(tool_ids):
            self.session.add(
                AgentVersionTool(
                    agent_version_id=version.id,
                    tool_id=tool_id,
                    sort_order=index,
                )
            )
        await write_audit(
            self.session,
            actor_user_id=actor.id,
            action="agent_tools.assigned",
            entity_type="agent_version",
            entity_id=version.id,
            request_id=request_id,
            metadata={"tool_ids": [tool.id for tool in tools]},
        )
        if commit:
            await self.session.commit()

    async def attach_tool_by_name_to_version(
        self,
        actor: User,
        version: AgentVersion,
        tool_name: str,
        request_id: str,
    ) -> bool:
        tool = await self.session.scalar(
            select(Tool).where(Tool.name == tool_name, Tool.status == "active")
        )
        if tool is None:
            return False
        existing = list(
            (
                await self.session.scalars(
                    select(AgentVersionTool)
                    .where(AgentVersionTool.agent_version_id == version.id)
                    .order_by(AgentVersionTool.sort_order)
                )
            ).all()
        )
        if any(link.tool_id == tool.id for link in existing):
            return True
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        if len(existing) >= settings.max_tools_per_agent:
            return False
        self.session.add(
            AgentVersionTool(
                agent_version_id=version.id,
                tool_id=tool.id,
                sort_order=len(existing),
            )
        )
        await write_audit(
            self.session,
            actor_user_id=actor.id,
            action="agent_tools.auto_attached",
            entity_type="agent_version",
            entity_id=version.id,
            request_id=request_id,
            metadata={"tool_id": tool.id, "tool_name": tool.name},
        )
        return True

    async def _load_active_tools(self, tool_ids: list[str]) -> list[Tool]:
        if not tool_ids:
            return []
        stmt = select(Tool).where(Tool.id.in_(tool_ids), Tool.status == "active")
        tools = {tool.id: tool for tool in (await self.session.scalars(stmt)).all()}
        if len(tools) != len(set(tool_ids)):
            raise ApiError("invalid_tools", "Only active registered tools can be attached")
        return [tools[tool_id] for tool_id in tool_ids]

    async def load_active_tools(self, tool_ids: list[str]) -> list[Tool]:
        return await self._load_active_tools(tool_ids)

    async def with_required_document_tool_ids(
        self,
        version: AgentVersion,
        tool_ids: list[str],
    ) -> list[str]:
        if not await self._has_rag_documents(version):
            return tool_ids
        required_tools = await self._load_required_document_tools()
        merged = list(tool_ids)
        for tool in required_tools:
            if tool.id not in merged:
                merged.append(tool.id)
        return merged

    async def _load_required_document_tools(self) -> list[Tool]:
        stmt = select(Tool).where(
            Tool.name.in_(REQUIRED_RAG_DOCUMENT_TOOL_NAMES),
            Tool.status == "active",
        )
        by_name = {tool.name: tool for tool in (await self.session.scalars(stmt)).all()}
        missing = [name for name in REQUIRED_RAG_DOCUMENT_TOOL_NAMES if name not in by_name]
        if missing:
            raise ApiError(
                "required_document_tools_missing",
                "RAG documents require the active RAG and Markdown keyword search tools",
                details={"tool_names": missing},
            )
        return [by_name[name] for name in REQUIRED_RAG_DOCUMENT_TOOL_NAMES]

    async def _has_rag_documents(self, version: AgentVersion) -> bool:
        if not version.id:
            return False
        asset_id = await self.session.scalar(
            select(PromptAsset.id)
            .where(
                PromptAsset.agent_version_id == version.id,
                PromptAsset.usage_mode == "rag",
            )
            .limit(1)
        )
        return asset_id is not None

    async def _get_tool(self, tool_id: str) -> Tool:
        tool = await self.session.get(Tool, tool_id)
        if tool is None:
            raise ApiError("not_found", "Tool not found", status.HTTP_404_NOT_FOUND)
        return tool

    async def _validate_script(self, script_code: str, package_names: list[str] | None = None) -> dict[str, Any]:
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        if len(script_code) > settings.max_tool_script_chars:
            raise ApiError("tool_too_large", "Tool script exceeds character limit")
        normalized_package_names = self._normalize_package_names(package_names or [])
        try:
            details = self.runner.inspect(script_code, package_names=normalized_package_names)
        except (SyntaxError, ToolScriptError) as exc:
            raise ApiError("invalid_tool_script", str(exc)) from exc
        diagnostics = run_pyright_diagnostics(script_code, package_names=available_tool_package_names())
        error_diagnostics = [diagnostic for diagnostic in diagnostics if diagnostic.get("severity") == "error"]
        if error_diagnostics:
            raise ApiError("invalid_tool_script", str(error_diagnostics[0].get("message") or "Pyright validation failed"))
        details["diagnostics"] = diagnostics
        return details

    @staticmethod
    def _opensandbox_config(settings: RuntimeSettingsRead) -> OpenSandboxRunnerConfig:
        app_settings = get_settings()
        return OpenSandboxRunnerConfig(
            domain=app_settings.opensandbox_domain,
            protocol=app_settings.opensandbox_protocol,
            api_key=app_settings.opensandbox_api_key,
            use_server_proxy=app_settings.opensandbox_use_server_proxy,
            image=settings.opensandbox_tool_image,
            cpu=settings.opensandbox_cpu,
            memory=settings.opensandbox_memory,
            timeout_pad_seconds=settings.opensandbox_timeout_pad_seconds,
            network_policy=settings.opensandbox_network_policy,
        )

    def _script_runtime_validation_failure(self, tool: Tool) -> dict[str, Any] | None:
        try:
            self.runner.inspect(tool.script_code, package_names=tool.package_names or [])
        except (SyntaxError, ToolScriptError) as exc:
            diagnostic = self._script_diagnostic(exc)
            return self._script_failure_result(tool, diagnostic["message"], [diagnostic])
        diagnostics = run_pyright_diagnostics(tool.script_code, package_names=available_tool_package_names())
        error_diagnostics = [diagnostic for diagnostic in diagnostics if diagnostic.get("severity") == "error"]
        if not error_diagnostics:
            return None
        return self._script_failure_result(
            tool,
            str(error_diagnostics[0].get("message") or "Pyright validation failed"),
            diagnostics,
        )

    def _script_failure_result(self, tool: Tool, error: str, diagnostics: list[dict[str, Any]]) -> dict[str, Any]:
        result = {
            "ok": False,
            "result": None,
            "error": error,
            "elapsed_ms": 0,
            "execution_backend": "validation",
            "runtime_metadata": {"diagnostics": diagnostics},
            "output_text": "",
        }
        return self._with_execution_strategy_metadata(result, tool)

    def _with_validation_guidance(
        self,
        script_code: str,
        details: dict[str, Any],
        package_names: list[str],
    ) -> dict[str, Any]:
        guided = dict(details)
        guided["derived_schema"] = guided.get("input_schema_json") or {}
        guided["package_resolution"] = self._package_resolution_for_script(script_code, package_names)
        guided["contract_warnings"] = self._contract_warnings(guided, guided["package_resolution"])
        return guided

    def _package_resolution_for_script(
        self,
        script_code: str,
        package_names: list[str],
    ) -> list[dict[str, str]]:
        imported_modules = _imported_module_names(script_code)
        imported_roots = {
            root_package_name(name)
            for name in imported_modules
            if name not in ALLOWED_MODULE_IMPORTS
        }
        available_names = set(available_tool_package_names())
        available_roots = {root_package_name(name) for name in available_names}
        rows: list[dict[str, str]] = []

        for imported_root in sorted(imported_roots):
            if imported_root in BLOCKED_PACKAGE_IMPORTS:
                rows.append(
                    {
                        "name": imported_root,
                        "status": "blocked",
                        "reason": "sandbox 정책상 허용하지 않는 import입니다.",
                    }
                )
            elif imported_root in available_roots:
                rows.append(
                    {
                        "name": imported_root,
                        "status": "available",
                        "reason": "런타임 패키지 카탈로그에 있어 import 가능합니다.",
                    }
                )
            else:
                rows.append(
                    {
                        "name": imported_root,
                        "status": "unavailable",
                        "reason": "코드에서 import했지만 런타임 패키지 카탈로그에 없습니다.",
                    }
                )

        deduped: dict[tuple[str, str], dict[str, str]] = {}
        for row in rows:
            deduped[(row["name"], row["status"])] = row
        return list(deduped.values())

    @staticmethod
    def _contract_warnings(
        details: dict[str, Any],
        package_resolution: list[dict[str, str]],
    ) -> list[dict[str, str]]:
        warnings: list[dict[str, str]] = []
        if details.get("mode") == "legacy_payload":
            warnings.append(
                {
                    "code": "tool.legacy_payload",
                    "message": "legacy run(payload)는 호환용입니다. 새 Tool은 @tool 함수와 typed named args를 권장합니다.",
                }
            )
        if not details.get("has_docstring"):
            warnings.append(
                {
                    "code": "tool.docstring_missing",
                    "message": "docstring이 없으면 모델이 Tool 호출 시점과 인자 의미를 덜 정확하게 이해할 수 있습니다.",
                }
            )
        if not (details.get("input_schema_json") or {}).get("properties"):
            warnings.append(
                {
                    "code": "tool.schema_empty",
                    "message": "모델이 볼 구조화 입력 schema가 비어 있습니다.",
                }
            )
        for item in package_resolution:
            if item.get("status") in {"unavailable", "blocked"}:
                warnings.append(
                    {
                        "code": f"tool.package.{item.get('status')}",
                        "message": f"{item.get('name')}: {item.get('reason')}",
                    }
                )
        return warnings

    @staticmethod
    def _normalize_group_name(value: str | None) -> str:
        group_name = str(value or "").strip()
        return group_name or "기본"

    @staticmethod
    def _normalize_package_names(package_names: list[str] | None) -> list[str]:
        try:
            return normalize_tool_package_names(package_names or [])
        except ToolScriptError as exc:
            raise ApiError("invalid_tool_packages", str(exc)) from exc

    @staticmethod
    def _normalize_tool_type(value: str | None) -> str:
        tool_type = str(value or "python").strip()
        return tool_type or "python"

    @staticmethod
    def _normalize_execution_strategy(value: str | None, *, tool_type: str) -> str:
        strategy = str(value or "").strip() or default_tool_execution_strategy(tool_type)
        if strategy not in TOOL_EXECUTION_STRATEGIES:
            raise ApiError(
                "invalid_tool_execution_strategy",
                "Tool execution strategy must be sandbox, host_context, or hybrid",
            )
        if is_contextual_tool_type(tool_type) and strategy != TOOL_EXECUTION_STRATEGY_HOST_CONTEXT:
            raise ApiError(
                "invalid_tool_execution_strategy",
                "RAG/Grep context tools must use host_context execution strategy",
            )
        return strategy

    @classmethod
    def _with_execution_strategy_metadata(cls, result: dict[str, Any], tool: Tool) -> dict[str, Any]:
        normalized = dict(result)
        metadata = normalized.get("runtime_metadata")
        if not isinstance(metadata, dict):
            metadata = {}
        metadata["execution_strategy"] = cls._normalize_execution_strategy(
            getattr(tool, "execution_strategy", None),
            tool_type=tool.tool_type,
        )
        normalized["runtime_metadata"] = metadata
        return normalized

    @classmethod
    def _normalize_test_cases(cls, test_cases: list[ToolSavedTestCase | dict[str, Any]] | None) -> list[dict[str, Any]]:
        normalized: list[dict[str, Any]] = []
        for index, raw_case in enumerate(test_cases or [], start=1):
            case = raw_case if isinstance(raw_case, ToolSavedTestCase) else ToolSavedTestCase.model_validate(raw_case)
            payload = dict(case.payload or {})
            input_message = str(case.input_message or "").strip() or cls._input_message_from_payload(payload)
            normalized.append(
                {
                    "id": str(case.id or f"case-{index}").strip()[:80] or f"case-{index}",
                    "name": str(case.name or f"테스트 {index}").strip()[:120] or f"테스트 {index}",
                    "input_message": input_message,
                    "payload": payload,
                }
            )
        return normalized

    @staticmethod
    def _input_schema_for_save(input_schema_json: dict[str, Any], script_details: dict[str, Any]) -> dict[str, Any]:
        if input_schema_json:
            return input_schema_json
        if script_details.get("mode") == "structured_kwargs":
            return dict(script_details.get("input_schema_json") or {})
        return input_schema_json

    @staticmethod
    def _input_message_from_payload(payload: dict[str, Any]) -> str:
        for key in ("input_message", "input", "text", "query", "expression", "items", "rows"):
            value = payload.get(key)
            if isinstance(value, str):
                return value
        return ""

    @staticmethod
    def _validate_status(status_value: str) -> None:
        if status_value not in {"active", "inactive"}:
            raise ApiError("invalid_status", "Tool status must be active or inactive")

    @staticmethod
    def _script_diagnostic(exc: SyntaxError | ToolScriptError) -> dict[str, Any]:
        if isinstance(exc, SyntaxError):
            message = exc.msg or str(exc)
            return {
                "severity": "error",
                "source": "python",
                "code": "python.syntax",
                "message": message,
                "line": exc.lineno,
                "column": exc.offset,
                "end_line": exc.end_lineno,
                "end_column": exc.end_offset,
            }
        return {
            "severity": "error",
            "source": getattr(exc, "source", "tool-contract"),
            "code": getattr(exc, "code", "tool.contract"),
            "message": str(exc),
            "line": getattr(exc, "line", None),
            "column": getattr(exc, "column", None),
            "end_line": getattr(exc, "end_line", None),
            "end_column": getattr(exc, "end_column", None),
        }

    @staticmethod
    def _require_admin(user: User) -> None:
        if user.role != "admin":
            raise ApiError("forbidden", "Admin role required", status.HTTP_403_FORBIDDEN)

    @staticmethod
    def _snapshot(tool: Tool) -> dict[str, Any]:
        return {
            "id": tool.id,
            "name": tool.name,
            "description": tool.description,
            "tool_type": tool.tool_type,
            "execution_strategy": tool.execution_strategy,
            "group_name": tool.group_name,
            "status": tool.status,
            "version_number": tool.version_number,
            "script_sha256": hashlib.sha256(tool.script_code.encode()).hexdigest(),
            "input_schema_json": tool.input_schema_json,
            "package_names": tool.package_names,
            "test_cases_json": tool.test_cases_json,
            "timeout_seconds": tool.timeout_seconds,
        }

    @staticmethod
    def _result_to_text(result: dict[str, Any]) -> str:
        if result.get("ok"):
            return json.dumps(result.get("result"), ensure_ascii=False)
        return str(result.get("error") or "")


def _imported_module_names(script_code: str) -> set[str]:
    try:
        tree = ast.parse(script_code)
    except SyntaxError:
        return set()
    modules: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            modules.add(node.module)
    return modules
