from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from contextlib import suppress
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent_runtime.graph import build_runtime_graph
from app.agent_runtime.rag_references import collect_rag_references
from app.models.chat import ChatMessage
from app.models.chat import ChatSession
from app.models.run import AgentRun, AgentRunAgent, AgentRunStep
from app.schemas.runtime import RuntimeRunRequest
from app.services.audit_service import write_audit


def sse(event: str, data: dict, *, event_id: int | None = None) -> bytes:
    payload = json.dumps(data, ensure_ascii=False)
    lines = []
    if event_id is not None:
        lines.append(f"id: {event_id}")
    lines.extend([f"event: {event}", f"data: {payload}", ""])
    return ("\n".join(lines) + "\n").encode("utf-8")


async def persist_step(
    session: AsyncSession,
    *,
    run_id: str,
    step_type: str,
    output_text: str,
    metadata: dict | None = None,
    agent_version_id: str | None = None,
) -> None:
    session.add(
        AgentRunStep(
            run_id=run_id,
            step_type=step_type,
            agent_version_id=agent_version_id,
            status="completed",
            output_text=output_text,
            metadata_json=metadata or {},
        )
    )


async def update_run_agent_status(session: AsyncSession, run_id: str, status: str) -> None:
    await session.execute(
        update(AgentRunAgent).where(AgentRunAgent.run_id == run_id).values(status=status)
    )


def merge_graph_update(state: dict[str, Any], update: dict[str, Any]) -> None:
    for node_update in update.values():
        if not isinstance(node_update, dict):
            continue
        for key, value in node_update.items():
            if key in {
                "worker_results",
                "harness_decisions",
                "task_events",
                "permission_decisions",
                "guardrail_reports",
                "errors",
            }:
                state.setdefault(key, [])
                state[key].extend(value or [])
            else:
                state[key] = value


async def iter_graph_stream(
    state: dict[str, Any],
) -> AsyncGenerator[tuple[str, Any], None]:
    graph_stream = build_runtime_graph().astream(state, stream_mode=["custom", "updates"])
    iterator = graph_stream.__aiter__()
    next_item = asyncio.create_task(iterator.__anext__())
    try:
        while True:
            done, _pending = await asyncio.wait({next_item}, timeout=15)
            if not done:
                yield ("heartbeat", None)
                continue
            try:
                yield next_item.result()
            except StopAsyncIteration:
                break
            next_item = asyncio.create_task(iterator.__anext__())
    finally:
        if not next_item.done():
            next_item.cancel()
            with suppress(asyncio.CancelledError):
                await next_item
        with suppress(Exception):
            await graph_stream.aclose()


async def persist_run_result(
    session: AsyncSession,
    run: AgentRun,
    result: dict[str, Any],
) -> None:
    effective_mode = result.get("execution_mode", run.execution_mode)
    for report in result.get("guardrail_reports", []):
        await persist_step(
            session,
            run_id=run.id,
            step_type=f"{report.get('stage', 'unknown')}_guardrail",
            output_text="guardrail completed",
            metadata=report,
        )
    if result.get("plan"):
        strategy = result.get("execution_strategy", "parallel")
        plan_text = "\n".join(
            (
                f"{task.get('order', index)}. [{strategy}] "
                f"{task['agent_name']}: {task['question']}"
                + (f" (reason: {task.get('reason')})" if task.get("reason") else "")
            )
            for index, task in enumerate(result.get("plan", []), start=1)
        )
        await persist_step(
            session,
            run_id=run.id,
            step_type="central_planner",
            output_text=plan_text,
            metadata={
                "execution_strategy": strategy,
                "planner_fallback_reason": result.get("planner_fallback_reason", ""),
            },
        )
    if effective_mode != "single_agent" and result.get("router_decision"):
        await persist_step(
            session,
            run_id=run.id,
            step_type="router",
            output_text=", ".join(result.get("router_decision", [])),
            metadata={"execution_strategy": result.get("execution_strategy", "parallel")},
        )
    for decision in result.get("harness_decisions", []):
        await persist_step(
            session,
            run_id=run.id,
            step_type="harness_decision",
            output_text=f"{decision.get('stage', 'unknown')}:{decision.get('outcome', 'unknown')}",
            metadata=decision,
            agent_version_id=decision.get("agent_version_id") or None,
        )
    for task_event in result.get("task_events", []):
        await persist_step(
            session,
            run_id=run.id,
            step_type="task_lifecycle",
            output_text=f"{task_event.get('task_id', '')}:{task_event.get('status', '')}",
            metadata=task_event,
            agent_version_id=task_event.get("agent_version_id") or None,
        )
    for permission in result.get("permission_decisions", []):
        await persist_step(
            session,
            run_id=run.id,
            step_type="permission_decision",
            output_text=f"{permission.get('tool_id', '')}:{permission.get('behavior', '')}",
            metadata=permission,
            agent_version_id=permission.get("agent_version_id") or None,
        )
    if result.get("synthesis_verification"):
        await persist_step(
            session,
            run_id=run.id,
            step_type="synthesis_verification",
            output_text=str(result["synthesis_verification"].get("final_status", "")),
            metadata=result["synthesis_verification"],
        )
    for item in result.get("worker_results", []):
        model_config = item.get("model_config", {})
        await persist_step(
            session,
            run_id=run.id,
            step_type="llm_call",
            agent_version_id=item["agent_version_id"],
            output_text="model call completed",
            metadata={
                "agent_name": item["agent_name"],
                "execution_mode": effective_mode,
                "central_task": item["central_task"],
                "execution_engine": item.get("execution_engine", "legacy"),
                "insufficient_evidence": item.get("insufficient_evidence", False),
                "evidence": item.get("evidence", []),
                "application_outputs": item.get("application_outputs", {}),
                "tool_selection": item.get("tool_selection", {}),
                "agent_loop_fallback_reason": item.get("agent_loop_fallback_reason", ""),
                **model_config,
            },
        )
        for tool_result in item.get("tool_results", []):
            rag_references = collect_rag_references(
                [{**item, "tool_results": [tool_result]}]
            )
            await persist_step(
                session,
                run_id=run.id,
                step_type="tool_execution",
                agent_version_id=item["agent_version_id"],
                output_text=json.dumps(tool_result.get("result"), ensure_ascii=False)
                if tool_result.get("ok")
                else str(tool_result.get("error", "")),
                metadata={
                    "tool_id": tool_result.get("tool_id"),
                    "tool_name": tool_result.get("tool_name"),
                    "tool_type": tool_result.get("tool_type"),
                    "rag_references": rag_references,
                    "ok": tool_result.get("ok", False),
                    "input": tool_result.get("input", {}),
                    "risk_class": tool_result.get("risk_class", ""),
                    "permission_decision": tool_result.get("permission_decision", {}),
                },
            )
        metadata = {
            "agent_name": item["agent_name"],
            "execution_mode": effective_mode,
            "execution_engine": item.get("execution_engine", "legacy"),
            "insufficient_evidence": item.get("insufficient_evidence", False),
            "evidence": item.get("evidence", []),
            "application_outputs": item.get("application_outputs", {}),
            "tool_selection": item.get("tool_selection", {}),
            "harness_decisions": item.get("harness_decisions", []),
            "agent_loop_fallback_reason": item.get("agent_loop_fallback_reason", ""),
            **model_config,
        }
        if effective_mode != "single_agent":
            metadata["central_task"] = item["central_task"]
        await persist_step(
            session,
            run_id=run.id,
            step_type="worker",
            agent_version_id=item["agent_version_id"],
            output_text=item["output"],
            metadata=metadata,
        )


async def stream_runtime_events(
    session: AsyncSession, payload: RuntimeRunRequest
) -> AsyncGenerator[bytes, None]:
    seq = 0

    def emit(event: str, data: dict | None = None) -> bytes:
        nonlocal seq
        seq += 1
        event_data = dict(data or {})
        event_data.setdefault("run_id", payload.run_id)
        event_data["seq"] = seq
        event_data["type"] = event
        event_data["timestamp"] = datetime.now(UTC).isoformat()
        return sse(event, event_data, event_id=seq)

    run = await session.get(AgentRun, payload.run_id)
    if run is None:
        yield emit("run.failed", {"error": "run_not_found"})
        return

    run.status = "running"
    run.started_at = datetime.now(UTC)
    await update_run_agent_status(session, run.id, "running")
    await session.commit()
    yield emit("run.started", {"execution_mode": run.execution_mode})

    state = {
        "run_id": payload.run_id,
        "user_id": payload.user_id,
        "input_message": payload.input_message,
        "conversation_history": [item.model_dump() for item in payload.conversation_history],
        "runtime_settings": payload.runtime_settings,
        "execution_mode": payload.execution_mode,
        "selected_agent_versions": [item.model_dump() for item in payload.selected_agent_versions],
        "worker_results": [],
        "harness_decisions": [],
        "task_events": [],
        "permission_decisions": [],
        "guardrail_reports": [],
        "errors": [],
    }
    result = dict(state)
    result["worker_results"] = []
    result["harness_decisions"] = []
    result["task_events"] = []
    result["permission_decisions"] = []
    result["guardrail_reports"] = []
    result["errors"] = []
    try:
        async for mode, chunk in iter_graph_stream(state):
            if mode == "heartbeat":
                yield emit("heartbeat")
                continue
            if mode == "updates":
                merge_graph_update(result, chunk)
                continue
            if mode == "custom":
                event = chunk.get("event", "runtime.event")
                data = chunk.get("data", {})
                yield emit(event, data if isinstance(data, dict) else {"value": data})

        effective_mode = result.get("execution_mode", payload.execution_mode)
        await persist_run_result(session, run, result)
        final_answer = result.get("final_answer", "")
        rag_references = collect_rag_references(result.get("worker_results", []))
        if result.get("errors"):
            blocking_errors = {"input_blocked", "output_blocked"}
            run.status = "blocked" if blocking_errors.intersection(result["errors"]) else "failed"
            await update_run_agent_status(session, run.id, run.status)
            run.completed_at = datetime.now(UTC)
            await write_audit(
                session,
                actor_user_id=payload.user_id,
                action=f"agent_run.{run.status}",
                entity_type="agent_run",
                entity_id=run.id,
                request_id=run.id,
                metadata={"errors": result["errors"]},
            )
            await session.commit()
            event = "guardrail.blocked" if run.status == "blocked" else "run.failed"
            guardrail_report = next(iter(result.get("guardrail_reports", [])), {})
            yield emit(
                event,
                {
                    "errors": result["errors"],
                    "status": run.status,
                    "terminal": True,
                    "stage": guardrail_report.get("stage"),
                    "checks": guardrail_report.get("issues", []),
                },
            )
        else:
            run.status = "completed"
            run.execution_mode = effective_mode
            run.final_answer = final_answer
            await update_run_agent_status(session, run.id, "completed")
            final_step = "single_agent_answer" if effective_mode == "single_agent" else "synthesizer"
            await persist_step(
                session,
                run_id=run.id,
                step_type=final_step,
                output_text=final_answer,
                metadata={"rag_references": rag_references},
            )
            if run.session_id:
                session.add(
                    ChatMessage(
                        session_id=run.session_id,
                        role="assistant",
                        content=final_answer,
                        run_id=run.id,
                        metadata_json={"rag_references": rag_references},
                    )
                )
                chat_session = await session.get(ChatSession, run.session_id)
                if chat_session is not None:
                    chat_session.updated_at = datetime.now(UTC)
            run.completed_at = datetime.now(UTC)
            await write_audit(
                session,
                actor_user_id=payload.user_id,
                action="agent_run.completed",
                entity_type="agent_run",
                entity_id=run.id,
                request_id=run.id,
                metadata={"execution_mode": effective_mode},
            )
            await session.commit()
            yield emit(
                "run.completed",
                {
                    "final_answer": final_answer,
                    "execution_mode": effective_mode,
                    "rag_references": rag_references,
                },
            )
    except Exception as exc:
        run.status = "failed"
        await update_run_agent_status(session, run.id, "failed")
        run.completed_at = datetime.now(UTC)
        await persist_step(
            session,
            run_id=run.id,
            step_type="error",
            output_text="",
            metadata={"error": str(exc)},
        )
        await write_audit(
            session,
            actor_user_id=payload.user_id,
            action="agent_run.failed",
            entity_type="agent_run",
            entity_id=run.id,
            request_id=run.id,
            metadata={"error": str(exc)},
        )
        await session.commit()
        yield emit("run.failed", {"error": str(exc), "status": "failed", "terminal": True})
