from __future__ import annotations

from langgraph.graph import END

from app.agent_runtime.state import RuntimeState
from app.agent_runtime.streaming import emit_runtime_event
from app.services.guardrail_service import GuardrailService


def input_guardrail(state: RuntimeState) -> dict:
    emit_runtime_event("step.started", {"step": "input_guardrail"}, state=state, node="input_guardrail")
    result = GuardrailService().evaluate_text(state["input_message"], target_type="runtime_input")
    emit_runtime_event(
        "guardrail.checked",
        {"stage": "input", "is_blocking": result.is_blocking, "checks": result.to_checks()},
        state=state,
        node="input_guardrail",
    )
    if result.is_blocking:
        emit_runtime_event(
            "guardrail.blocked",
            {"stage": "input", "errors": ["input_blocked"], "checks": result.to_checks()},
            state=state,
            node="input_guardrail",
        )
        return {"guardrail_reports": [{"stage": "input", "issues": result.to_checks()}], "errors": ["input_blocked"]}
    emit_runtime_event("step.completed", {"step": "input_guardrail"}, state=state, node="input_guardrail")
    return {"guardrail_reports": [{"stage": "input", "issues": result.to_checks()}]}


def should_continue_after_input(state: RuntimeState) -> str:
    return END if state.get("errors") else "load_agents"


def output_guardrail(state: RuntimeState) -> dict:
    emit_runtime_event("step.started", {"step": "output_guardrail"}, state=state, node="output_guardrail")
    result = GuardrailService().evaluate_text(state.get("final_answer", ""), target_type="runtime_output")
    emit_runtime_event(
        "guardrail.checked",
        {"stage": "output", "is_blocking": result.is_blocking, "checks": result.to_checks()},
        state=state,
        node="output_guardrail",
    )
    if result.is_blocking:
        emit_runtime_event(
            "guardrail.blocked",
            {"stage": "output", "errors": ["output_blocked"], "checks": result.to_checks()},
            state=state,
            node="output_guardrail",
        )
        return {"guardrail_reports": [{"stage": "output", "issues": result.to_checks()}], "errors": ["output_blocked"]}
    emit_runtime_event("step.completed", {"step": "output_guardrail"}, state=state, node="output_guardrail")
    return {"guardrail_reports": [{"stage": "output", "issues": result.to_checks()}]}


def persist_result(state: RuntimeState) -> dict:
    emit_runtime_event("step.completed", {"step": "persist_result"}, state=state, node="persist_result")
    return {}
