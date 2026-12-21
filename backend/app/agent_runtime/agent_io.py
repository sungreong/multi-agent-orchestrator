from __future__ import annotations

import json
import re
from typing import Any

from app.agent_runtime.budget import BudgetExceeded, get_current_budget
from app.agent_runtime.cache import exact_cache_key, get_runtime_exact_cache
from app.agent_runtime.harness import tool_permission_decision
from app.agent_runtime.llm.factory import get_llm_client
from app.agent_runtime.llm.model_policy import resolve_model_config
from app.agent_runtime.state import RuntimeAgent, RuntimeTool
from app.agent_runtime.streaming import emit_runtime_event
from app.core.config import get_settings
from app.core.database import AsyncSessionLocal
from app.services.builtin_tools import (
    contextual_tool_payload,
    default_tool_execution_strategy,
    is_contextual_tool_type,
    run_contextual_tool,
)
from app.services.chat_document_history import HISTORY_OPERATIONS
from app.services.tool_payload import build_tool_payload
from app.services.tool_runner import OpenSandboxRunnerConfig, ScriptToolRunner

TOOL_EVENT_PREVIEW_CHARS = 2000
CALCULATION_TOOL_MARKERS = (
    "계산",
    "검산",
    "calculator",
    "calculate",
    "calculation",
    "arithmetic",
    "산식",
    "수식",
)
ARITHMETIC_REQUEST_KEYWORDS = (
    "계산",
    "검산",
    "산식",
    "수식",
    "더하기",
    "빼기",
    "곱하기",
    "나누기",
    "합계",
    "calculator",
    "calculate",
    "arithmetic",
)
CHECKLIST_TOOL_MARKERS = ("체크리스트", "checklist")
CHECKLIST_REQUEST_KEYWORDS = (
    "체크리스트",
    "checklist",
    "점검 항목",
    "검토 항목",
    "확인 항목",
    "todo",
)
TABLE_MARKDOWN_TOOL_MARKERS = (
    "마크다운",
    "markdown",
    "table",
    "표 변환",
    "표로",
    "테이블",
)
TABLE_MARKDOWN_REQUEST_KEYWORDS = (
    "마크다운",
    "markdown",
    "표로",
    "테이블",
    "table",
    "정리표",
    "문서로",
)
TEXT_STATS_TOOL_MARKERS = (
    "length",
    "글자",
    "단어",
    "통계",
    "word count",
    "text stats",
)
TEXT_STATS_REQUEST_KEYWORDS = (
    "길이",
    "글자 수",
    "글자수",
    "단어 수",
    "단어수",
    "줄 수",
    "줄수",
    "통계",
    "length",
    "word count",
    "characters",
)
DOCUMENT_TOOL_KEYWORDS = (
    "문서",
    "근거",
    "검색",
    "찾아",
    "찾아서",
    "인용",
    "출처",
    "정책",
    "규정",
    "자료",
    "reference",
    "cite",
    "search",
    "rag",
    "grep",
)
FOLLOW_UP_CONTEXT_RULE = (
    "현재 사용자 메시지가 짧은 후속 질문이나 정정이면 최근 대화의 직전 사용자 질문과 "
    "직전 답변을 먼저 기준으로 삼아 무엇을 다시 검토해야 하는지 해석하세요. "
    "'아니지', '왜?', '그럼 언제까지야?' 같은 표현을 단독 의미로 답하지 마세요."
)


async def run_agent_tools(
    agent: RuntimeAgent,
    input_message: str,
    *,
    state: dict,
    node: str,
) -> tuple[list[dict], dict[str, Any]]:
    tool_selection = await select_agent_tools(agent, input_message, state=state, node=node)
    selected_tool_ids = set(tool_selection.get("selected_tool_ids", []))
    results = []
    for tool in agent.get("tools", []):
        if tool["id"] not in selected_tool_ids:
            continue
        results.append(
            await execute_agent_tool(
                agent,
                tool,
                input_message=input_message,
                payload=default_tool_payload(agent, tool, input_message),
                state=state,
                node=node,
            )
        )
    return results, tool_selection


async def select_agent_tools(
    agent: RuntimeAgent,
    input_message: str,
    *,
    state: dict,
    node: str,
) -> dict[str, Any]:
    tools = agent.get("tools", [])
    if not tools:
        return {
            "selection_engine": "none",
            "selected_tool_ids": [],
            "rejected_tools": [],
        }
    fallback_reason = ""
    raw_output = ""
    try:
        raw_output = await _call_tool_selector(agent, input_message, tools, state=state, node=node)
        selection = _parse_tool_selection(raw_output, tools)
        selection = _filter_unavailable_contextual_tools(agent, tools, selection)
        selection["selection_engine"] = "llm_tool_selector"
        selection["raw_output"] = raw_output[:TOOL_EVENT_PREVIEW_CHARS]
        return selection
    except BudgetExceeded:
        raise
    except Exception as exc:  # noqa: BLE001 - fallback keeps legacy workers usable.
        fallback_reason = str(exc) or exc.__class__.__name__
    selection = _filter_unavailable_contextual_tools(
        agent,
        tools,
        _heuristic_tool_selection(agent, input_message, tools),
    )
    selection["selection_engine"] = "heuristic_tool_selector"
    selection["fallback_reason"] = fallback_reason
    selection["raw_output"] = raw_output[:TOOL_EVENT_PREVIEW_CHARS]
    return selection


async def _call_tool_selector(
    agent: RuntimeAgent,
    input_message: str,
    tools: list[RuntimeTool],
    *,
    state: dict,
    node: str,
) -> str:
    cache_key = exact_cache_key(
        "tool_selector",
        {
            "agent_version_id": agent["version_id"],
            "input_message": input_message,
            "tools": _tool_selector_cards(tools),
        },
    )
    cached = get_runtime_exact_cache().get(cache_key)
    if isinstance(cached, str):
        emit_runtime_event(
            "cache.hit",
            {"cache": "tool_selector", "channel": "tool_selector"},
            state=state,
            node=node,
        )
        return cached
    emit_runtime_event(
        "llm.started",
        {
            "channel": "tool_selector",
            "agent_id": agent["agent_id"],
            "agent_version_id": agent["version_id"],
            "agent_name": agent["name"],
            **model_config(agent),
        },
        state=state,
        node=node,
    )
    output = await get_llm_client(agent).generate(
        system_prompt=_tool_selector_prompt(agent, input_message, tools),
        user_input=input_message,
        agent_name=agent["name"],
    )
    emit_runtime_event(
        "llm.completed",
        {
            "channel": "tool_selector",
            "agent_id": agent["agent_id"],
            "agent_version_id": agent["version_id"],
            "agent_name": agent["name"],
            "output_chars": len(output),
            **_budget_event_fields(),
            **model_config(agent),
        },
        state=state,
        node=node,
    )
    get_runtime_exact_cache().set(cache_key, output)
    return output


def _tool_selector_prompt(
    agent: RuntimeAgent,
    input_message: str,
    tools: list[RuntimeTool],
) -> str:
    return "\n\n".join(
        [
            (
                "You are the worker tool selector for a multi-agent platform. "
                "Choose only the tools that are necessary before this worker answers. Return JSON only."
            ),
            (
                "Rules:\n"
                "- If the worker can answer from its instructions, prompt assets, or prior context, select no tools.\n"
                "- Do not run every attached tool by default.\n"
                "- Select formatting tools such as checklist, table, or markdown converters only when the user explicitly asks for that output format.\n"
                "- Select calculator tools only for explicit arithmetic expressions, numeric calculation, formula verification, or direct calculator requests.\n"
                "- Select document search tools only when document evidence, retrieval, exact keyword search, or citations are needed.\n"
                "- Never invent tool_id values.\n"
                "- For every unselected tool, include a concise rejected_tools reason."
            ),
            "# Worker Agent",
            json.dumps(
                {
                    "agent_name": agent["name"],
                    "short_description": agent.get("short_description", ""),
                    "long_description": agent.get("long_description", ""),
                },
                ensure_ascii=False,
            ),
            "# Current Task",
            input_message,
            "# Available Tools JSON",
            json.dumps(_tool_selector_cards(tools), ensure_ascii=False),
            "# Output JSON Schema",
            (
                '{"selected_tool_ids":["tool-id"],'
                '"rejected_tools":[{"tool_id":"tool-id","reason":"why not needed"}]}'
            ),
        ]
    )


def _tool_selector_cards(tools: list[RuntimeTool]) -> list[dict[str, Any]]:
    return [
        {
            "tool_id": tool["id"],
            "tool_name": tool["name"],
            "description": tool.get("description", ""),
            "tool_type": tool.get("tool_type", ""),
            "execution_strategy": _tool_execution_strategy(tool),
            "group_name": tool.get("group_name", "기본"),
            "input_schema_json": tool.get("input_schema_json", {}),
        }
        for tool in tools
    ]


def _parse_tool_selection(raw_output: str, tools: list[RuntimeTool]) -> dict[str, Any]:
    data = json.loads(_extract_json_object(raw_output))
    if not isinstance(data, dict):
        raise TypeError("tool_selector_output_not_object")
    tools_by_id = {tool["id"]: tool for tool in tools}
    selected_tool_ids = []
    seen = set()
    for item in data.get("selected_tool_ids", []):
        tool_id = str(item or "").strip()
        if tool_id in tools_by_id and tool_id not in seen:
            selected_tool_ids.append(tool_id)
            seen.add(tool_id)
    rejected_tools = _normalize_rejected_tools(data.get("rejected_tools"), tools, set(selected_tool_ids))
    return {
        "selected_tool_ids": selected_tool_ids,
        "rejected_tools": rejected_tools,
    }


def _normalize_rejected_tools(
    raw_rejected: Any,
    tools: list[RuntimeTool],
    selected_tool_ids: set[str],
) -> list[dict[str, str]]:
    rejected_by_id = {}
    if isinstance(raw_rejected, list):
        for item in raw_rejected:
            if not isinstance(item, dict):
                continue
            tool_id = str(item.get("tool_id") or "").strip()
            if not tool_id or tool_id in selected_tool_ids:
                continue
            rejected_by_id[tool_id] = str(item.get("reason") or "not_needed").strip()
    rejected = []
    for tool in tools:
        if tool["id"] in selected_tool_ids:
            continue
        rejected.append(
            {
                "tool_id": tool["id"],
                "tool_name": tool["name"],
                "reason": rejected_by_id.get(tool["id"], "not_needed_for_current_task"),
            }
        )
    return rejected


def _extract_json_object(value: str) -> str:
    text = value.strip()
    if text.startswith("```"):
        text = text.removeprefix("```json").removeprefix("```").strip()
        text = text.removesuffix("```").strip()
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end < start:
        raise ValueError("tool_selector_json_not_found")
    return text[start : end + 1]


def _heuristic_tool_selection(
    agent: RuntimeAgent,
    input_message: str,
    tools: list[RuntimeTool],
) -> dict[str, Any]:
    selected = [
        tool["id"]
        for tool in tools
        if _heuristic_tool_needed(agent, tool, input_message)
    ]
    return {
        "selected_tool_ids": selected,
        "rejected_tools": [
            {
                "tool_id": tool["id"],
                "tool_name": tool["name"],
                "reason": "heuristic_not_needed_for_current_task",
            }
            for tool in tools
            if tool["id"] not in set(selected)
        ],
    }


def has_search_documents(agent: RuntimeAgent) -> bool:
    registered = agent.get("has_rag_documents")
    # Older API payloads did not distinguish searchable documents from inline context.
    return bool(agent.get("prompt_assets")) if registered is None else registered


def _filter_unavailable_contextual_tools(
    agent: RuntimeAgent,
    tools: list[RuntimeTool],
    selection: dict[str, Any],
) -> dict[str, Any]:
    searchable = has_search_documents(agent)
    if searchable and agent.get("search_mode") != "quick":
        return selection
    contextual_ids = {
        tool["id"]
        for tool in tools
        if is_contextual_tool_type(tool.get("tool_type", "")) and (not searchable or tool.get("tool_type") == "grep")
    }
    if not contextual_ids:
        return selection
    selected = [
        tool_id
        for tool_id in selection.get("selected_tool_ids", [])
        if tool_id not in contextual_ids
    ]
    rejected_by_id = {
        str(item.get("tool_id")): dict(item)
        for item in selection.get("rejected_tools", [])
        if isinstance(item, dict) and item.get("tool_id")
    }
    for tool in tools:
        if tool["id"] in contextual_ids:
            rejected_by_id[tool["id"]] = {
                "tool_id": tool["id"],
                "tool_name": tool["name"],
                "reason": "quick_mode" if searchable else "no_prompt_assets_for_contextual_search",
            }
    return {
        **selection,
        "selected_tool_ids": selected,
        "rejected_tools": list(rejected_by_id.values()),
    }


def _heuristic_tool_needed(agent: RuntimeAgent, tool: RuntimeTool, input_message: str) -> bool:
    text = _normalize_tool_text(input_message)
    tool_text = _normalize_tool_text(
        f"{tool['name']} {tool.get('description', '')} {tool.get('tool_type', '')}"
    )
    if is_contextual_tool_type(tool.get("tool_type", "")):
        return _has_any_tool_keyword(text, DOCUMENT_TOOL_KEYWORDS)
    if _has_any_tool_keyword(tool_text, CALCULATION_TOOL_MARKERS):
        return _needs_arithmetic_tool(text)
    if _has_any_tool_keyword(tool_text, CHECKLIST_TOOL_MARKERS):
        return _has_any_tool_keyword(text, CHECKLIST_REQUEST_KEYWORDS)
    if _has_any_tool_keyword(tool_text, TABLE_MARKDOWN_TOOL_MARKERS):
        return _has_any_tool_keyword(text, TABLE_MARKDOWN_REQUEST_KEYWORDS)
    if _has_any_tool_keyword(tool_text, TEXT_STATS_TOOL_MARKERS):
        return _has_any_tool_keyword(text, TEXT_STATS_REQUEST_KEYWORDS)
    return _has_any_tool_keyword(text, _tool_name_tokens(tool))


def _tool_name_tokens(tool: RuntimeTool) -> tuple[str, ...]:
    return tuple(token for token in _normalize_tool_text(tool["name"]).split() if len(token) >= 3)


def _normalize_tool_text(value: str) -> str:
    text = str(value or "").lower().replace("×", "*")
    return re.sub(r"(?<=\d)x(?=\d)", "*", text)


def _has_any_tool_keyword(text: str, keywords: tuple[str, ...]) -> bool:
    return any(keyword in text for keyword in keywords)


def _needs_arithmetic_tool(text: str) -> bool:
    if re.search(r"\d+\s*[\+\-\*/]\s*\d+", text):
        return True
    return _has_any_tool_keyword(text, ARITHMETIC_REQUEST_KEYWORDS)


def default_tool_payload(
    agent: RuntimeAgent,
    tool: RuntimeTool,
    input_message: str,
) -> dict[str, Any]:
    if is_contextual_tool_type(tool.get("tool_type", "")):
        return contextual_tool_payload(tool, input_message)
    return build_tool_payload(
        input_message=input_message,
        agent_name=agent["name"],
        tool_name=tool["name"],
        input_schema_json=tool.get("input_schema_json"),
    )


async def execute_agent_tool(
    agent: RuntimeAgent,
    tool: RuntimeTool,
    *,
    input_message: str,
    payload: dict[str, Any],
    state: dict,
    node: str,
) -> dict:
    permission = tool_permission_decision(agent, tool, state)
    emit_runtime_event(
        "tool.permission.checked",
        permission,
        state=state,
        node=node,
    )
    if permission["behavior"] != "allow":
        return _permission_blocked_tool_result(agent, tool, payload, permission, state=state, node=node)

    event_input = _tool_input_for_event(payload, tool.get("input_schema_json"))
    emit_runtime_event(
        "tool.started",
        {
            "tool_id": tool["id"],
            "tool_name": tool["name"],
            "tool_type": tool.get("tool_type", ""),
            "operation": payload.get("operation", "search"),
            "execution_strategy": _tool_execution_strategy(tool),
            **_tool_event_fields("input", event_input),
            "agent_id": agent["agent_id"],
            "agent_version_id": agent["version_id"],
            "agent_name": agent["name"],
        },
        state=state,
        node=node,
    )
    result = await _execute_tool_with_cache(
        agent,
        tool,
        input_message=input_message,
        payload=payload,
        state=state,
    )
    result = _normalize_tool_execution_result(result)
    normalized = {
        "tool_id": tool["id"],
        "tool_name": tool["name"],
        "tool_type": tool.get("tool_type", ""),
        "execution_strategy": _tool_execution_strategy(tool),
        "input": event_input,
        "agent_id": agent["agent_id"],
        "agent_version_id": agent["version_id"],
        "agent_name": agent["name"],
        "ok": result.get("ok", False),
        "result": result.get("result"),
        "error": result.get("error", ""),
        "elapsed_ms": result.get("elapsed_ms", 0),
        "cache_hit": result.get("cache_hit", False),
        "execution_backend": result.get("execution_backend", ""),
        "runtime_metadata": result.get("runtime_metadata", {}),
        "risk_class": permission["risk_class"],
        "permission_decision": permission,
    }
    document = result.get("result") if is_contextual_tool_type(tool.get("tool_type", "")) else None
    counts = {}
    if isinstance(document, dict):
        for key in ("matches", "documents", "headings"):
            if isinstance(document.get(key), list):
                counts["match_count"] = len(document[key])
        if "verified" in document:
            counts["verified"] = document["verified"]
    emit_runtime_event(
        "tool.completed",
        {
            **counts,
            "tool_id": tool["id"],
            "tool_name": tool["name"],
            "tool_type": tool.get("tool_type", ""),
            "operation": payload.get("operation", "search"),
            "ok": result.get("ok", False),
            "error": result.get("error", ""),
            "elapsed_ms": result.get("elapsed_ms", 0),
            "cache_hit": result.get("cache_hit", False),
            "execution_backend": result.get("execution_backend", ""),
            "execution_strategy": _tool_execution_strategy(tool),
            "runtime_metadata": result.get("runtime_metadata", {}),
            **_tool_event_fields("input", event_input),
            **_tool_event_fields("output", result.get("result") if result.get("ok") else None),
            "agent_id": agent["agent_id"],
            "agent_version_id": agent["version_id"],
            "agent_name": agent["name"],
        },
        state=state,
        node=node,
    )
    return normalized


def _permission_blocked_tool_result(
    agent: RuntimeAgent,
    tool: RuntimeTool,
    payload: dict[str, Any],
    permission: dict[str, Any],
    *,
    state: dict,
    node: str,
) -> dict:
    event = "tool.permission.required" if permission["behavior"] == "ask" else "tool.permission.denied"
    event_input = _tool_input_for_event(payload, tool.get("input_schema_json"))
    error = f"tool_permission_{permission['behavior']}:{permission['reason']}"
    emit_runtime_event(event, {**permission, **_tool_event_fields("input", event_input)}, state=state, node=node)
    emit_runtime_event(
        "tool.completed",
        {
            "tool_id": tool["id"],
            "tool_name": tool["name"],
            "ok": False,
            "error": error,
            "elapsed_ms": 0,
            "cache_hit": False,
            "execution_backend": "",
            "execution_strategy": _tool_execution_strategy(tool),
            "runtime_metadata": {"permission_blocked": True, "risk_class": permission["risk_class"]},
            **_tool_event_fields("input", event_input),
            **_tool_event_fields("output", None),
            "agent_id": agent["agent_id"],
            "agent_version_id": agent["version_id"],
            "agent_name": agent["name"],
        },
        state=state,
        node=node,
    )
    return {
        "tool_id": tool["id"],
        "tool_name": tool["name"],
        "tool_type": tool.get("tool_type", ""),
        "execution_strategy": _tool_execution_strategy(tool),
        "input": event_input,
        "agent_id": agent["agent_id"],
        "agent_version_id": agent["version_id"],
        "agent_name": agent["name"],
        "ok": False,
        "result": None,
        "error": error,
        "elapsed_ms": 0,
        "cache_hit": False,
        "execution_backend": "",
        "runtime_metadata": {"permission_blocked": True, "risk_class": permission["risk_class"]},
        "risk_class": permission["risk_class"],
        "permission_decision": permission,
    }


def _normalize_tool_execution_result(result: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(result)
    payload = normalized.get("result")
    if normalized.get("ok") and isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, str) and error and "result" not in payload:
            normalized["ok"] = False
            normalized["error"] = error
    return normalized


async def _execute_tool_with_cache(
    agent: RuntimeAgent,
    tool: RuntimeTool,
    *,
    input_message: str,
    payload: dict[str, Any],
    state: dict,
) -> dict[str, Any]:
    if is_contextual_tool_type(tool.get("tool_type", "")):
        cache_key = exact_cache_key(
            "tool",
            {
                "tool_id": tool["id"],
                "agent_version_id": agent["version_id"],
                "tool_type": tool.get("tool_type", ""),
                "execution_strategy": _tool_execution_strategy(tool),
                "payload": payload,
                "document_revision": agent.get("document_revision", ""),
                "input_schema_json": tool.get("input_schema_json", {}),
            },
        )
        history = payload.get("operation") in HISTORY_OPERATIONS
        cached = None if history else get_runtime_exact_cache().get(cache_key)
        if isinstance(cached, dict):
            return {**cached, "elapsed_ms": 0, "cache_hit": True}
        async with state.get("document_session_factory", AsyncSessionLocal)() as session:
            result = await run_contextual_tool(
                session,
                agent_version_id=agent["version_id"],
                user_id=state.get("user_id"),
                tool=tool,
                input_message=input_message,
                payload=payload,
            )
        if result.get("ok") and not history:
            get_runtime_exact_cache().set(cache_key, dict(result))
        return result
    result = await ScriptToolRunner().run(
        script_code=tool["script_code"],
        payload=payload,
        timeout_seconds=tool["timeout_seconds"],
        max_output_chars=_max_tool_output_chars(state),
        package_names=tool.get("package_names", []),
        execution_backend=_tool_execution_backend(state),
        opensandbox_config=_opensandbox_config_from_state(state),
    )
    return _with_tool_execution_strategy(result, tool)


def _max_tool_output_chars(state: dict) -> int:
    value: Any = None
    runtime_settings = state.get("runtime_settings")
    if isinstance(runtime_settings, dict):
        value = runtime_settings.get("max_tool_output_chars")
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return get_settings().max_tool_output_chars


def _tool_execution_backend(state: dict) -> str:
    runtime_settings = state.get("runtime_settings")
    if isinstance(runtime_settings, dict):
        backend = runtime_settings.get("tool_execution_backend")
        if backend in {"local", "opensandbox"}:
            return str(backend)
    return get_settings().tool_execution_backend


def _tool_execution_strategy(tool: RuntimeTool) -> str:
    strategy = str(tool.get("execution_strategy") or "").strip()
    if strategy:
        return strategy
    return default_tool_execution_strategy(str(tool.get("tool_type", "")))


def _with_tool_execution_strategy(result: dict[str, Any], tool: RuntimeTool) -> dict[str, Any]:
    normalized = dict(result)
    metadata = normalized.get("runtime_metadata")
    if not isinstance(metadata, dict):
        metadata = {}
    metadata["execution_strategy"] = _tool_execution_strategy(tool)
    normalized["runtime_metadata"] = metadata
    return normalized


def _opensandbox_config_from_state(state: dict) -> OpenSandboxRunnerConfig:
    app_settings = get_settings()
    runtime_settings = state.get("runtime_settings") if isinstance(state.get("runtime_settings"), dict) else {}
    return OpenSandboxRunnerConfig(
        domain=app_settings.opensandbox_domain,
        protocol=app_settings.opensandbox_protocol,
        api_key=app_settings.opensandbox_api_key,
        use_server_proxy=app_settings.opensandbox_use_server_proxy,
        image=str(runtime_settings.get("opensandbox_tool_image") or app_settings.opensandbox_tool_image),
        cpu=str(runtime_settings.get("opensandbox_cpu") or app_settings.opensandbox_cpu),
        memory=str(runtime_settings.get("opensandbox_memory") or app_settings.opensandbox_memory),
        timeout_pad_seconds=_safe_int(
            runtime_settings.get("opensandbox_timeout_pad_seconds"),
            app_settings.opensandbox_timeout_pad_seconds,
        ),
        network_policy=str(runtime_settings.get("opensandbox_network_policy") or app_settings.opensandbox_network_policy),
    )


def _safe_int(value: Any, fallback: int) -> int:
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return fallback


def _tool_input_for_event(
    payload: dict[str, Any],
    input_schema_json: dict[str, Any] | None,
) -> dict[str, Any]:
    properties = _schema_properties(input_schema_json)
    if properties:
        selected = {key: payload[key] for key in properties if key in payload}
        if selected:
            return selected
    if "query" in payload:
        return {"query": payload["query"]}
    return {"input": payload.get("input", "")}


def _schema_properties(input_schema_json: dict[str, Any] | None) -> dict[str, Any]:
    if not input_schema_json:
        return {}
    properties = input_schema_json.get("properties")
    if isinstance(properties, dict):
        return properties
    if input_schema_json.get("type") == "object":
        return {}
    return dict(input_schema_json)


def _tool_event_fields(prefix: str, value: Any) -> dict[str, Any]:
    raw_value, preview, truncated = _event_value(value)
    return {
        prefix: raw_value,
        f"{prefix}_preview": preview,
        f"{prefix}_truncated": truncated,
    }


def _event_value(value: Any) -> tuple[Any | None, str, bool]:
    try:
        serialized = json.dumps(value, ensure_ascii=False)
        json_safe = True
    except TypeError:
        serialized = str(value)
        json_safe = False
    truncated = len(serialized) > TOOL_EVENT_PREVIEW_CHARS
    preview = (
        f"{serialized[:TOOL_EVENT_PREVIEW_CHARS]}...[truncated]"
        if truncated
        else serialized
    )
    return (value if json_safe and not truncated else None, preview, truncated)


def build_tool_context(tool_results: list[dict]) -> str:
    if not tool_results:
        return ""
    lines = ["# Tool Results"]
    for item in tool_results:
        value = _format_tool_context_value(item["result"]) if item["ok"] else f"ERROR: {item['error']}"
        lines.append(f"- {item['tool_name']}: {value}")
    return "\n".join(lines)


def _format_tool_context_value(value: Any) -> str:
    try:
        return json.dumps(value, ensure_ascii=False)
    except TypeError:
        return str(value)


def build_history_context(history: list[dict]) -> str:
    if not history:
        return ""
    labels = {"user": "User", "assistant": "Assistant", "system": "System"}
    lines = ["# Recent Conversation"]
    for item in history:
        content = str(item.get("content", "")).strip()
        if not content:
            continue
        role = labels.get(str(item.get("role", "")).lower(), "Message")
        lines.append(f"{role}: {content}")
    return "\n".join(lines) if len(lines) > 1 else ""


def model_config(agent: RuntimeAgent) -> dict:
    config = resolve_model_config(agent)
    return {
        key: value
        for key, value in config.items()
        if key not in {"base_url", "api_key_env_name", "api_key_value"}
    }


async def generate_agent_output(
    agent: RuntimeAgent,
    *,
    state: dict,
    user_input: str,
    prompt: str,
    event: str,
    channel: str,
    node: str,
) -> str:
    chunks = []
    emit_runtime_event(
        "llm.started",
        {
            "channel": channel,
            "agent_id": agent["agent_id"],
            "agent_version_id": agent["version_id"],
            "agent_name": agent["name"],
            **model_config(agent),
        },
        state=state,
        node=node,
    )
    async for token in get_llm_client(agent).generate_stream(
        system_prompt=prompt,
        user_input=user_input,
        agent_name=agent["name"],
    ):
        chunks.append(token)
        emit_runtime_event(
            event,
            {
                "token": token,
                "channel": channel,
                "agent_id": agent["agent_id"],
                "agent_version_id": agent["version_id"],
                "agent_name": agent["name"],
            },
            state=state,
            node=node,
        )
    output = "".join(chunks)
    emit_runtime_event(
        "llm.completed",
        {
            "channel": channel,
            "agent_id": agent["agent_id"],
            "agent_version_id": agent["version_id"],
            "agent_name": agent["name"],
            "output_chars": len(output),
            **_budget_event_fields(),
            **model_config(agent),
        },
        state=state,
        node=node,
    )
    return output


def _budget_event_fields() -> dict[str, Any]:
    budget = get_current_budget()
    return {"run_budget": budget.summary()} if budget is not None else {}
