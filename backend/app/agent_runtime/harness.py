from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from app.agent_runtime.streaming import emit_runtime_event

HARNESS_DECISION_EVENT = "harness.decision.recorded"
TEXT_PREVIEW_CHARS = 240
DEFAULT_ALLOWED_RISK_CLASSES = {"read", "compute"}
DEFAULT_APPROVAL_RISK_CLASSES = {"write", "network", "external_write", "destructive"}


def compile_agent_contracts(
    agents: list[Mapping[str, Any]],
    *,
    state: Mapping[str, Any],
    node: str,
) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    contracts = {str(agent.get("version_id", "")): _agent_contract(agent) for agent in agents}
    decision = record_harness_decision(
        stage="agent_contract",
        source="runtime_contract_compiler",
        outcome="compiled",
        state=state,
        node=node,
        metadata={
            "contract_count": len(contracts),
            "agent_version_ids": list(contracts.keys()),
        },
    )
    emit_runtime_event(
        "agent_contracts.compiled",
        {"contract_count": len(contracts), "agent_version_ids": list(contracts.keys())},
        state=state,
        node=node,
    )
    return contracts, decision


def record_task_event(
    status: str,
    *,
    state: Mapping[str, Any],
    node: str,
    task: Mapping[str, Any],
    agent: Mapping[str, Any] | None = None,
    reason: str = "",
    metadata: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    event = {
        "task_id": task.get("task_id", ""),
        "status": status,
        "reason": reason,
        "agent_version_id": task.get("agent_version_id", ""),
        "agent_name": task.get("agent_name", ""),
        "order": task.get("order"),
        "question_preview": text_preview(task.get("question", "")),
        "metadata": dict(metadata or {}),
    }
    if agent:
        event["agent_id"] = agent.get("agent_id", "")
    emit_runtime_event(f"task.{status}", event, state=state, node=node)
    return event


def tool_permission_decision(
    agent: Mapping[str, Any],
    tool: Mapping[str, Any],
    state: Mapping[str, Any],
) -> dict[str, Any]:
    risk_class = classify_tool_risk(tool)
    tool_id = str(tool.get("id", ""))
    settings = state.get("runtime_settings") if isinstance(state.get("runtime_settings"), Mapping) else {}
    approved_tool_ids = set(_string_list(settings.get("approved_tool_ids")))
    denied_tool_ids = set(_string_list(settings.get("denied_tool_ids")))
    allowed_risks = set(_string_list(settings.get("allowed_tool_risk_classes"))) or DEFAULT_ALLOWED_RISK_CLASSES
    approval_risks = set(_string_list(settings.get("approval_tool_risk_classes"))) or DEFAULT_APPROVAL_RISK_CLASSES
    contracts = state.get("agent_contracts") if isinstance(state.get("agent_contracts"), Mapping) else {}
    contract = contracts.get(agent.get("version_id", "")) if isinstance(contracts, Mapping) else None
    allowed_tool_ids = set(contract.get("allowed_tool_ids", [])) if isinstance(contract, Mapping) else set()

    behavior = "allow"
    source = "agent_contract"
    reason = "allowed_by_contract"
    if tool_id in denied_tool_ids:
        behavior, source, reason = "deny", "runtime_policy", "tool_id_denied"
    elif allowed_tool_ids and tool_id not in allowed_tool_ids:
        behavior, source, reason = "deny", "agent_contract", "tool_not_allowed_for_agent"
    elif tool_id in approved_tool_ids:
        behavior, source, reason = "allow", "runtime_approval", "tool_id_preapproved"
    elif risk_class in approval_risks:
        behavior, source, reason = "ask", "risk_class", f"{risk_class}_requires_approval"
    elif risk_class not in allowed_risks:
        behavior, source, reason = "ask", "runtime_policy", f"{risk_class}_not_in_allowed_risk_classes"

    return {
        "tool_id": tool_id,
        "tool_name": tool.get("name", ""),
        "tool_type": tool.get("tool_type", ""),
        "agent_id": agent.get("agent_id", ""),
        "agent_version_id": agent.get("version_id", ""),
        "agent_name": agent.get("name", ""),
        "risk_class": risk_class,
        "behavior": behavior,
        "source": source,
        "reason": reason,
        "requires_approval": behavior == "ask",
    }


def classify_tool_risk(tool: Mapping[str, Any]) -> str:
    tool_type = str(tool.get("tool_type", "")).lower()
    text = _tool_text(tool)
    if tool_type in {"rag", "grep", "markdown_context"}:
        return "read"
    if _contains_any(text, ("remove-item", "rm -rf", "rmtree", "unlink(", "os.remove", "drop table", "truncate table")):
        return "destructive"
    if _contains_any(text, ("send_email", "smtp", "slack", "webhook", "post(", ".post(", "external_write")):
        return "external_write"
    if _contains_any(text, ("requests.", "httpx.", "urllib", "socket.", "fetch(", "http://", "https://")):
        return "network"
    if _contains_any(text, ("open(", "write_text", "write_bytes", ".write(", "save(", "insert into", "update ")):
        return "write"
    if _contains_any(text, ("calculator", "calculate", "calculation", "arithmetic", "계산", "검산")):
        return "compute"
    return "compute"


def verify_synthesis_answer(
    final_answer: str,
    *,
    state: Mapping[str, Any],
    worker_results: list[Mapping[str, Any]],
) -> dict[str, Any]:
    checks = []
    if not final_answer.strip():
        checks.append({"code": "empty_final_answer", "severity": "block"})
    internal_markers = [
        marker
        for marker in ("중앙 에이전트 전달 질문", "Worker Evidence", "# Recent Conversation")
        if marker in final_answer
    ]
    if internal_markers:
        checks.append({"code": "internal_context_leak", "severity": "revise", "markers": internal_markers})
    unsupported_workers = [
        item.get("agent_name", "")
        for item in worker_results
        if item.get("insufficient_evidence")
    ]
    status = "pass"
    if any(item.get("severity") == "block" for item in checks):
        status = "block"
    elif checks:
        status = "revise"
    return {
        "final_status": status,
        "checks": checks,
        "worker_count": len(worker_results),
        "unsupported_worker_names": unsupported_workers,
        "final_answer_preview": text_preview(final_answer),
        "run_id": state.get("run_id", ""),
    }


def record_harness_decision(
    *,
    stage: str,
    source: str,
    outcome: str,
    state: Mapping[str, Any],
    node: str,
    reason: str = "",
    agent: Mapping[str, Any] | None = None,
    task: Mapping[str, Any] | None = None,
    tool: Mapping[str, Any] | None = None,
    metadata: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    decision = {
        "stage": stage,
        "source": source,
        "outcome": outcome,
        "reason": reason,
        "metadata": dict(metadata or {}),
    }
    if agent:
        decision.update(
            {
                "agent_id": agent.get("agent_id", ""),
                "agent_version_id": agent.get("version_id", ""),
                "agent_name": agent.get("name", ""),
            }
        )
    if task:
        decision.update(
            {
                "task_agent_version_id": task.get("agent_version_id", ""),
                "task_agent_name": task.get("agent_name", ""),
                "task_order": task.get("order"),
                "task_question_preview": text_preview(task.get("question", "")),
            }
        )
    if tool:
        decision.update(
            {
                "tool_id": tool.get("id", ""),
                "tool_name": tool.get("name", ""),
                "tool_type": tool.get("tool_type", ""),
            }
        )
    emit_runtime_event(HARNESS_DECISION_EVENT, decision, state=state, node=node)
    return decision


def session_context_metadata(state: Mapping[str, Any]) -> dict[str, Any]:
    history = state.get("conversation_history") or []
    messages = [
        item
        for item in history
        if isinstance(item, Mapping) and str(item.get("content", "")).strip()
    ]
    latest_user = _latest_by_role(messages, "user")
    latest_assistant = _latest_by_role(messages, "assistant")
    return {
        "has_recent_history": bool(messages),
        "history_turn_count": len(messages),
        "latest_user_message_preview": text_preview(latest_user.get("content", "")) if latest_user else "",
        "latest_assistant_message_preview": text_preview(latest_assistant.get("content", ""))
        if latest_assistant
        else "",
    }


def text_preview(value: Any, limit: int = TEXT_PREVIEW_CHARS) -> str:
    text = str(value or "").strip()
    if len(text) <= limit:
        return text
    return f"{text[:limit]}..."


def _latest_by_role(messages: list[Mapping[str, Any]], role: str) -> Mapping[str, Any] | None:
    for item in reversed(messages):
        if str(item.get("role", "")).lower() == role:
            return item
    return None


def _agent_contract(agent: Mapping[str, Any]) -> dict[str, Any]:
    tools = agent.get("tools", []) if isinstance(agent.get("tools"), list) else []
    capabilities = [_tool_capability(tool) for tool in tools if isinstance(tool, Mapping)]
    return {
        "agent_version_id": agent.get("version_id", ""),
        "agent_name": agent.get("name", ""),
        "responsibility_scope": [
            text_preview(agent.get("short_description", "")),
            text_preview(agent.get("long_description", "")),
        ],
        "allowed_tool_ids": [item["tool_id"] for item in capabilities],
        "denied_tool_ids": [],
        "allowed_risk_classes": sorted({item["risk_class"] for item in capabilities} | {"compute", "read"}),
        "max_tool_calls": len(capabilities),
        "required_evidence_level": "summary",
        "capabilities": capabilities,
    }


def _tool_capability(tool: Mapping[str, Any]) -> dict[str, Any]:
    risk_class = classify_tool_risk(tool)
    return {
        "tool_id": tool.get("id", ""),
        "tool_name": tool.get("name", ""),
        "tool_type": tool.get("tool_type", ""),
        "risk_class": risk_class,
        "requires_approval": risk_class in DEFAULT_APPROVAL_RISK_CLASSES,
        "timeout_seconds": tool.get("timeout_seconds", 0),
    }


def _tool_text(tool: Mapping[str, Any]) -> str:
    return " ".join(
        str(part or "").lower()
        for part in (
            tool.get("id", ""),
            tool.get("name", ""),
            tool.get("description", ""),
            tool.get("tool_type", ""),
            tool.get("execution_strategy", ""),
            tool.get("script_code", ""),
        )
    )


def _string_list(value: Any) -> list[str]:
    if isinstance(value, str):
        return [item.strip() for item in value.split(",") if item.strip()]
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return []


def _contains_any(text: str, needles: tuple[str, ...]) -> bool:
    return any(needle in text for needle in needles)
