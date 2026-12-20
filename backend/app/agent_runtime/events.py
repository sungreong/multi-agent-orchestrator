from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import AsyncGenerator
from contextlib import aclosing, suppress
from datetime import UTC, datetime
from typing import Any

import anyio
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent_runtime.budget import BudgetExceeded, run_budget
from app.agent_runtime.execution_modes import TEMPLATES, is_failed_result
from app.agent_runtime.graph import build_runtime_graph
from app.agent_runtime.rag_references import collect_rag_references
from app.models.chat import ChatMessage, ChatSession
from app.models.run import AgentRun, AgentRunAgent, AgentRunStep
from app.schemas.runtime import RuntimeRunRequest
from app.services.audit_service import write_audit
from app.services.run_lifecycle import end_unfinished_run

TERMINAL_AGENT_STATUSES = frozenset({"completed", "failed", "blocked", "skipped", "cancelled"})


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
        update(AgentRunAgent)
        .where(AgentRunAgent.run_id == run_id, AgentRunAgent.status.not_in(TERMINAL_AGENT_STATUSES))
        .values(status=status)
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
    for critique in result.get("debate_critiques", []):
        await persist_step(
            session, run_id=run.id, step_type="critique", agent_version_id=critique["agent_version_id"],
            output_text=critique.get("critique", ""),
            metadata={"agent_name": critique["agent_name"], "status": critique["status"]},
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


async def _finalize_interrupted_run(
    session: AsyncSession, payload: RuntimeRunRequest, reason: str
) -> None:
    try:
        await session.rollback()
        await end_unfinished_run(session, payload.run_id, payload.user_id, reason)
    except Exception:
        logging.getLogger(__name__).exception("Failed to finalize interrupted run %s", payload.run_id)
        with suppress(Exception):
            await session.rollback()


async def _finalize_shielded(
    session: AsyncSession, payload: RuntimeRunRequest, reason: str
) -> None:
    task = asyncio.ensure_future(_finalize_interrupted_run(session, payload, reason))
    with anyio.CancelScope(shield=True):
        while not task.done():
            with suppress(asyncio.CancelledError):
                await asyncio.shield(task)


async def stream_runtime_events(
    session: AsyncSession, payload: RuntimeRunRequest
) -> AsyncGenerator[bytes, None]:
    inner = _stream_runtime_events(session, payload)
    try:
        async for chunk in inner:
            yield chunk
    except GeneratorExit:
        await _finalize_shielded(session, payload, "runtime_stream_closed")
        raise
    except asyncio.CancelledError:
        await _finalize_shielded(session, payload, "runtime_cancelled")
        raise
    finally:
        with suppress(Exception):
            await inner.aclose()


class RunStopped(Exception):
    pass


async def monitored_graph(session: AsyncSession, state: dict):
    """Keep polling cancellation even while an LLM or tool is silent."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + state["runtime_settings"].get("timeout_seconds", 180)
    check_at = loop.time() + 0.5
    async with aclosing(iter_graph_stream(state)) as stream:
        while True:
            item = asyncio.create_task(anext(stream))
            try:
                while True:
                    done, _ = await asyncio.wait({item}, timeout=max(0, min(deadline, check_at) - loop.time()))
                    if loop.time() >= deadline:
                        raise TimeoutError("runtime_timeout")
                    if loop.time() >= check_at:
                        status = await session.scalar(select(AgentRun.status).where(AgentRun.id == state["run_id"]))
                        await session.commit()
                        if status != "running":
                            raise RunStopped
                        check_at = loop.time() + 0.5
                    if done:
                        break
                try:
                    value = item.result()
                except StopAsyncIteration:
                    return
                yield value
            finally:
                if not item.done():
                    item.cancel()
                with anyio.CancelScope(shield=True):
                    await asyncio.gather(item, return_exceptions=True)


async def _stream_runtime_events(
    session: AsyncSession, payload: RuntimeRunRequest
) -> AsyncGenerator[bytes, None]:
    with run_budget(payload.runtime_settings) as budget:
        async with aclosing(_execute_run(session, payload, budget)) as stream:
            async for chunk in stream:
                yield chunk


async def _execute_run(
    session: AsyncSession, payload: RuntimeRunRequest, budget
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
    if run is None or run.user_id != payload.user_id:
        yield emit("run.failed", {"error": "run_not_found"})
        return

    claimed = await session.execute(
        update(AgentRun).where(AgentRun.id == run.id, AgentRun.status == "created")
        .values(status="running", started_at=datetime.now(UTC))
    )
    if not claimed.rowcount:
        await session.rollback()
        yield emit("run.failed", {"error": "run_not_pending", "terminal": True})
        return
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
        async with aclosing(monitored_graph(session, state)) as graph_events:
            async for mode, chunk in graph_events:
                if mode == "heartbeat":
                    yield emit("heartbeat")
                    continue
                if mode == "updates":
                    merge_graph_update(result, chunk)
                    continue
                if mode == "custom":
                    event = chunk.get("event", "runtime.event")
                    data = chunk.get("data", {})
                    yield emit(event, {**(data if isinstance(data, dict) else {"value": data}), "usage": budget.summary()})

        if budget.token_limit is not None and budget.output_tokens > budget.token_limit:
            raise BudgetExceeded("output_budget_exceeded")
        # Acquire the write lock conditionally before storing any result or message.
        current = await session.execute(
            update(AgentRun).where(AgentRun.id == payload.run_id, AgentRun.status == "running")
            .values(status="running")
        )
        if not current.rowcount:
            raise RunStopped
        await persist_step(session, run_id=run.id, step_type="usage", output_text="", metadata=budget.summary())
        effective_mode = result.get("execution_mode", payload.execution_mode)
        workers = result.get("worker_results", [])
        failed = [item["agent_version_id"] for item in workers if is_failed_result(item)]
        if failed:
            await session.execute(update(AgentRunAgent).where(
                AgentRunAgent.run_id == run.id, AgentRunAgent.agent_version_id.in_(failed)
            ).values(status="failed"))
            if len(failed) == len(workers):
                result["errors"].append("all_agents_failed")
        if effective_mode == "auto" and workers:
            await session.execute(update(AgentRunAgent).where(
                AgentRunAgent.run_id == run.id,
                AgentRunAgent.agent_version_id.not_in([item["agent_version_id"] for item in workers]),
            ).values(status="skipped", routed=False))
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
            final_step = {
                **dict.fromkeys(TEMPLATES, "template_finalizer"),
                "single_agent": "single_agent_answer", "compare_mode": "compare_finalizer",
                "majority_vote": "decision_finalizer", "judge": "decision_finalizer", "refine": "decision_finalizer",
            }.get(effective_mode, "synthesizer")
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
                    "failed_version_ids": failed,
                    "usage": budget.summary(),
                    "execution_mode": effective_mode,
                    "rag_references": rag_references,
                },
            )
    except RunStopped:
        await session.rollback()
        yield emit("run.failed", {"error": "run_cancelled", "status": "cancelled", "terminal": True})
    except Exception as exc:
        reason = "runtime_error"
        if isinstance(exc, TimeoutError):
            reason = "runtime_timeout"
        elif isinstance(exc, BudgetExceeded) or budget.exhausted:
            reason = "output_budget_exceeded"
        else:
            logging.getLogger(__name__).exception("Runtime error for %s", payload.run_id)
        await session.rollback()
        await end_unfinished_run(session, payload.run_id, payload.user_id, reason)
        yield emit("run.failed", {"error": reason, "usage": budget.summary(), "status": "failed", "terminal": True})
