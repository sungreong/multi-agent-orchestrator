from __future__ import annotations

import json
from time import perf_counter
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.document_research import browse_documents
from app.services.markdown_context_search_service import (
    MarkdownContextSearchService,
    format_markdown_context_results,
)
from app.services.rag_service import (
    RAG_SEARCH_TOP_K_MAX,
    RAG_SEARCH_TOP_K_MIN,
    RagIndexService,
    format_rag_results,
)
from app.services.search_query_rewriter import rewrite_grep_keywords, rewrite_search_query
from app.services.system_settings_service import SystemSettingsService

RAG_TOOL_TYPE = "rag"
MARKDOWN_GREP_TOOL_TYPE = "grep"
RAG_TOOL_NAME = "에이전트 문서 검색(RAG)"
MARKDOWN_GREP_TOOL_NAME = "에이전트 문서 키워드 검색(Grep)"
CONTEXTUAL_TOOL_TYPES = {RAG_TOOL_TYPE, MARKDOWN_GREP_TOOL_TYPE}
REQUIRED_RAG_DOCUMENT_TOOL_NAMES = (RAG_TOOL_NAME, MARKDOWN_GREP_TOOL_NAME)
TOOL_EXECUTION_STRATEGY_SANDBOX = "sandbox"
TOOL_EXECUTION_STRATEGY_HOST_CONTEXT = "host_context"
TOOL_EXECUTION_STRATEGY_HYBRID = "hybrid"
TOOL_EXECUTION_STRATEGIES = {
    TOOL_EXECUTION_STRATEGY_SANDBOX,
    TOOL_EXECUTION_STRATEGY_HOST_CONTEXT,
    TOOL_EXECUTION_STRATEGY_HYBRID,
}


def is_contextual_tool_type(tool_type: str) -> bool:
    return tool_type in CONTEXTUAL_TOOL_TYPES


def default_tool_execution_strategy(tool_type: str) -> str:
    if is_contextual_tool_type(tool_type):
        return TOOL_EXECUTION_STRATEGY_HOST_CONTEXT
    return TOOL_EXECUTION_STRATEGY_SANDBOX


def contextual_tool_payload(tool: Any, input_message: str) -> dict[str, Any]:
    tool_type = _tool_value(tool, "tool_type", "")
    input_schema_json = _tool_value(tool, "input_schema_json", {}) or {}
    rewrite = rewrite_search_query(input_message, max_keywords=8)
    if tool_type == RAG_TOOL_TYPE:
        return {
            "query": rewrite.rag_query,
            "original_query": rewrite.original_query,
            "query_keywords": rewrite.keywords,
            "k": _schema_default(input_schema_json, "k"),
        }
    if tool_type == MARKDOWN_GREP_TOOL_TYPE:
        return {
            "query": rewrite.rag_query,
            "original_query": rewrite.original_query,
            "keywords": rewrite.keywords,
            "context_mode": _schema_default(input_schema_json, "context_mode"),
            "match_mode": _schema_default(input_schema_json, "match_mode"),
            "context_lines": _schema_default(input_schema_json, "context_lines"),
            "max_section_lines": _schema_default(input_schema_json, "max_section_lines"),
            "max_results": _schema_default(input_schema_json, "max_results"),
            "max_chars_per_result": _schema_default(input_schema_json, "max_chars_per_result"),
            "ignore_case": _schema_default(input_schema_json, "ignore_case"),
            "ignore_code_blocks": _schema_default(input_schema_json, "ignore_code_blocks"),
        }
    return {"input": input_message}


async def run_contextual_tool(
    session: AsyncSession,
    *,
    agent_version_id: str,
    tool: Any,
    input_message: str,
    payload: dict[str, Any] | None = None,
    user_id: str | None = None,
) -> dict[str, Any]:
    tool_type = _tool_value(tool, "tool_type", "")
    tool_payload = payload or contextual_tool_payload(tool, input_message)
    started = perf_counter()
    if tool_type == RAG_TOOL_TYPE:
        result = await _run_rag_tool(session, agent_version_id, input_message, tool_payload)
    elif tool_type == MARKDOWN_GREP_TOOL_TYPE:
        result = await _run_markdown_grep_tool(session, agent_version_id, tool_payload, user_id)
    else:
        result = {"ok": False, "result": None, "error": "unknown_contextual_tool"}
    result["elapsed_ms"] = int((perf_counter() - started) * 1000)
    result["execution_backend"] = TOOL_EXECUTION_STRATEGY_HOST_CONTEXT
    metadata = result.get("runtime_metadata")
    if not isinstance(metadata, dict):
        metadata = {}
    metadata["execution_strategy"] = TOOL_EXECUTION_STRATEGY_HOST_CONTEXT
    result["runtime_metadata"] = metadata
    result["output_text"] = _result_to_text(result)
    return result


async def _run_rag_tool(
    session: AsyncSession,
    agent_version_id: str,
    input_message: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    runtime_settings = await SystemSettingsService(session).get_runtime_settings()
    top_k = _payload_int(
        payload,
        "k",
        runtime_settings.rag_top_k,
        minimum=RAG_SEARCH_TOP_K_MIN,
        maximum=RAG_SEARCH_TOP_K_MAX,
    )
    query = str(payload.get("query") or input_message).strip() or input_message
    prompt_asset_ids = _payload_list(payload, "prompt_asset_ids")
    matches = await RagIndexService(session).search(
        agent_version_id,
        query,
        top_k=top_k,
        prompt_asset_ids=prompt_asset_ids,
    )
    return {
        "ok": True,
        "result": {
            "search_type": "semantic_rag",
            "query": query,
            "original_query": str(payload.get("original_query") or input_message),
            "query_keywords": _payload_keywords(payload, key="query_keywords"),
            "top_k": top_k,
            "prompt_asset_ids": prompt_asset_ids or [],
            **format_rag_results(matches),
        },
        "error": "",
    }


async def _run_markdown_grep_tool(
    session: AsyncSession,
    agent_version_id: str,
    payload: dict[str, Any],
    user_id: str | None = None,
) -> dict[str, Any]:
    service = MarkdownContextSearchService(session)
    if payload.get("operation", "search") != "search":
        return await browse_documents(service, agent_version_id, payload, user_id)
    keywords = _payload_keywords(payload)
    results = await service.search(
        agent_version_id,
        keywords,
        offset=_payload_int(payload, "offset", 0, minimum=0, maximum=10000000),
        prompt_asset_ids=_payload_list(payload, "prompt_asset_ids"),
        file_paths=_payload_list(payload, "file_paths"),
        root_dirs=_payload_list(payload, "root_dirs"),
        context_mode=str(payload.get("context_mode") or "section"),
        match_mode=str(payload.get("match_mode") or "any"),
        context_lines=_payload_int(payload, "context_lines", 4, minimum=0, maximum=30),
        max_section_lines=_payload_int(payload, "max_section_lines", 80, minimum=10, maximum=300),
        max_results=_payload_int(payload, "max_results", 8, minimum=1, maximum=20),
        max_chars_per_result=_payload_int(
            payload,
            "max_chars_per_result",
            2500,
            minimum=500,
            maximum=12000,
        ),
        ignore_case=_payload_bool(payload, "ignore_case", True),
        ignore_code_blocks=_payload_bool(payload, "ignore_code_blocks", True),
    )
    return {
        "ok": True,
        "result": {
            "query": str(payload.get("query") or ""),
            "original_query": str(payload.get("original_query") or payload.get("query") or ""),
            "keywords": keywords,
            "prompt_asset_ids": _payload_list(payload, "prompt_asset_ids") or [],
            "next_offset": service.next_offset,
            **format_markdown_context_results(results),
        },
        "error": "",
    }


def _payload_keywords(payload: dict[str, Any], *, key: str = "keywords") -> list[str]:
    value = payload.get(key)
    if isinstance(value, str):
        return rewrite_grep_keywords(value, max_keywords=8)
    if isinstance(value, list):
        return [str(item) for item in value]
    query = payload.get("query")
    if key == "keywords" and isinstance(query, str):
        return rewrite_grep_keywords(query, max_keywords=8)
    return []


def _payload_list(payload: dict[str, Any], key: str) -> list[str] | None:
    value = payload.get(key)
    if value is None:
        return None
    items: list[Any]
    if isinstance(value, str):
        items = [value]
    elif isinstance(value, list):
        items = value
    else:
        return None
    normalized = []
    seen = set()
    for item in items:
        text = str(item).strip()
        if not text or text in seen:
            continue
        normalized.append(text)
        seen.add(text)
    if normalized:
        return normalized
    return None


def _payload_int(
    payload: dict[str, Any],
    key: str,
    default: int,
    *,
    minimum: int | None = None,
    maximum: int | None = None,
) -> int:
    value = payload.get(key)
    try:
        parsed = int(value) if value is not None else int(default)
    except (TypeError, ValueError):
        parsed = int(default)
    if minimum is not None:
        parsed = max(minimum, parsed)
    if maximum is not None:
        parsed = min(maximum, parsed)
    return parsed


def _payload_bool(payload: dict[str, Any], key: str, default: bool) -> bool:
    value = payload.get(key)
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"true", "1", "yes", "y", "on"}:
            return True
        if normalized in {"false", "0", "no", "n", "off"}:
            return False
        return default
    return bool(value)


def _schema_default(input_schema_json: dict[str, Any], key: str) -> Any:
    if key in input_schema_json and not isinstance(input_schema_json.get(key), dict):
        return input_schema_json.get(key)
    properties = input_schema_json.get("properties")
    if not isinstance(properties, dict):
        return None
    schema = properties.get(key)
    if isinstance(schema, dict):
        return schema.get("default")
    return None


def _tool_value(tool: Any, key: str, default: Any = None) -> Any:
    if isinstance(tool, dict):
        return tool.get(key, default)
    return getattr(tool, key, default)


def _result_to_text(result: dict[str, Any]) -> str:
    if result.get("ok"):
        return json.dumps(result.get("result"), ensure_ascii=False)
    return str(result.get("error") or "")
