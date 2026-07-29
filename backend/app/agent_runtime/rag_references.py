from __future__ import annotations

from typing import Any


def collect_rag_references(worker_results: list[dict[str, Any]]) -> list[dict[str, Any]]:
    references: list[dict[str, Any]] = []
    seen: set[tuple[str, str, str, int, int, int, str]] = set()
    for worker in worker_results:
        for tool_result in worker.get("tool_results", []):
            if not _is_document_reference_tool_result(tool_result):
                continue
            result = tool_result.get("result")
            if not isinstance(result, dict):
                continue
            matches = result.get("matches")
            if not isinstance(matches, list):
                continue
            for match in matches:
                reference = _reference_from_match(worker, tool_result, match)
                if reference is None:
                    continue
                key = (
                    reference["agent_version_id"],
                    reference["prompt_asset_id"],
                    reference["tool_id"],
                    reference["chunk_index"],
                    reference["start_line"],
                    reference["end_line"],
                    reference["content"][:120],
                )
                if key in seen:
                    continue
                seen.add(key)
                references.append(reference)
    return references


def _is_document_reference_tool_result(tool_result: dict[str, Any]) -> bool:
    if not tool_result.get("ok", False):
        return False
    result = tool_result.get("result")
    if not isinstance(result, dict) or not isinstance(result.get("matches"), list):
        return False
    if tool_result.get("tool_type") in {"rag", "grep"}:
        return True
    return any(
        isinstance(match, dict)
        and _string(match.get("prompt_asset_id"))
        and _string(match.get("file_name"))
        and _string(match.get("content") or match.get("excerpt"))
        for match in result.get("matches", [])
    )


def _reference_from_match(
    worker: dict[str, Any],
    tool_result: dict[str, Any],
    match: Any,
) -> dict[str, Any] | None:
    if not isinstance(match, dict):
        return None
    prompt_asset_id = _string(match.get("prompt_asset_id"))
    file_name = _string(match.get("file_name"))
    content = _string(match.get("content") or match.get("excerpt"))
    if not prompt_asset_id or not file_name or not content:
        return None
    tool_type = _string(tool_result.get("tool_type"))
    reference_type = "grep" if tool_type == "grep" else "rag"
    return {
        "reference_type": reference_type,
        "agent_id": _string(tool_result.get("agent_id")),
        "agent_version_id": _string(
            tool_result.get("agent_version_id") or worker.get("agent_version_id")
        ),
        "agent_name": _string(tool_result.get("agent_name") or worker.get("agent_name")),
        "tool_id": _string(tool_result.get("tool_id")),
        "tool_name": _string(tool_result.get("tool_name")),
        "tool_type": tool_type,
        "query": _query_from_tool_input(tool_result.get("input")),
        "prompt_asset_id": prompt_asset_id,
        "file_name": file_name,
        "chunk_index": _integer(match.get("chunk_index")),
        "score": _float(match.get("score")),
        "start_line": _integer(match.get("start_line")),
        "end_line": _integer(match.get("end_line")),
        "heading_path": _string_list(match.get("heading_path")),
        "matched_keywords": _string_list(match.get("matched_keywords")),
        "matched_lines": _matched_lines(match.get("matched_lines")),
        "content_truncated": _bool(match.get("content_truncated")) or content.endswith("...[truncated]"),
        "content": content,
    }


def _query_from_tool_input(value: Any) -> str:
    if isinstance(value, dict):
        keywords = value.get("keywords")
        if isinstance(keywords, list):
            return ", ".join(str(item) for item in keywords if item)
        return _string(value.get("query") or value.get("input"))
    return ""


def _string(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _integer(value: Any) -> int:
    return value if isinstance(value, int) else 0


def _float(value: Any) -> float:
    return float(value) if isinstance(value, (int, float)) else 0.0


def _bool(value: Any) -> bool:
    return value if isinstance(value, bool) else False


def _string_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, str)]


def _matched_lines(value: Any) -> list[dict[str, str | int]]:
    if not isinstance(value, list):
        return []
    lines: list[dict[str, str | int]] = []
    for item in value:
        if not isinstance(item, dict):
            continue
        line = _integer(item.get("line"))
        text = _string(item.get("text"))
        if line and text:
            lines.append({"line": line, "text": text})
    return lines
