from __future__ import annotations

import asyncio

import anyio
import pytest
from sqlalchemy import select
from test_runtime_events import create_run, parse_sse, runtime_agent

from app.agent_runtime.events import stream_runtime_events
from app.models.audit import AuditLog
from app.models.run import AgentRun, AgentRunAgent, AgentRunStep
from app.schemas.runtime import RuntimeRunRequest


def make_payload(run_id: str, user_id: str) -> RuntimeRunRequest:
    return RuntimeRunRequest(
        run_id=run_id,
        user_id=user_id,
        input_message="중단 테스트",
        execution_mode="all_selected_multi_agent",
        selected_agent_versions=[runtime_agent("agent-1", "version-1", "에이전트")],
    )


async def add_children(session, run_id: str, statuses: list[str]) -> None:
    for index, status in enumerate(statuses):
        session.add(
            AgentRunAgent(
                run_id=run_id,
                agent_version_id=f"version-{index}",
                execution_order=index,
                status=status,
            )
        )
    await session.commit()


async def reload_run(session, run_id: str) -> AgentRun:
    return await session.scalar(
        select(AgentRun)
        .where(AgentRun.id == run_id)
        .execution_options(populate_existing=True)
    )


async def audit_actions(session, run_id: str) -> list[str]:
    rows = await session.scalars(select(AuditLog).where(AuditLog.entity_id == run_id))
    return [row.action for row in rows]


async def child_statuses(session, run_id: str) -> list[str]:
    rows = await session.scalars(
        select(AgentRunAgent)
        .where(AgentRunAgent.run_id == run_id)
        .order_by(AgentRunAgent.execution_order)
        .execution_options(populate_existing=True)
    )
    return [row.status for row in rows]


@pytest.fixture()
def hanging_graph(monkeypatch):
    async def fake_iter_graph_stream(_state):
        await asyncio.sleep(3600)
        yield ("heartbeat", None)

    monkeypatch.setattr("app.agent_runtime.events.iter_graph_stream", fake_iter_graph_stream)


@pytest.mark.asyncio
async def test_aclose_after_first_event_marks_run_and_children_failed(session) -> None:
    user = await create_run(session, "run-aclose")
    await add_children(session, "run-aclose", ["pending", "completed"])
    stream = stream_runtime_events(session, make_payload("run-aclose", user.id))

    event, _data = parse_sse(await stream.__anext__())
    await stream.aclose()

    assert event == "run.started"
    run = await reload_run(session, "run-aclose")
    assert run.status == "failed"
    assert run.completed_at is not None
    assert await child_statuses(session, "run-aclose") == ["failed", "completed"]
    assert await audit_actions(session, "run-aclose") == ["agent_run.failed"]
    error_step = await session.scalar(
        select(AgentRunStep).where(AgentRunStep.step_type == "error")
    )
    assert error_step.metadata_json["interrupted"] is True


@pytest.mark.asyncio
async def test_aclose_after_completed_commit_keeps_completed_and_audits_once(session) -> None:
    user = await create_run(session, "run-aclose-done")
    stream = stream_runtime_events(session, make_payload("run-aclose-done", user.id))

    async for chunk in stream:
        if parse_sse(chunk)[0] == "run.completed":
            break
    await stream.aclose()

    run = await reload_run(session, "run-aclose-done")
    assert run.status == "completed"
    assert await audit_actions(session, "run-aclose-done") == ["agent_run.completed"]


@pytest.mark.asyncio
async def test_asyncio_cancel_marks_running_run_failed(session, hanging_graph) -> None:
    user = await create_run(session, "run-cancel")
    await add_children(session, "run-cancel", ["running"])
    started = asyncio.Event()

    async def consume() -> None:
        async for chunk in stream_runtime_events(session, make_payload("run-cancel", user.id)):
            if parse_sse(chunk)[0] == "run.started":
                started.set()

    task = asyncio.create_task(consume())
    await asyncio.wait_for(started.wait(), timeout=5)
    await asyncio.sleep(0.05)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    run = await reload_run(session, "run-cancel")
    assert run.status == "failed"
    assert run.completed_at is not None
    assert await child_statuses(session, "run-cancel") == ["failed"]
    assert await audit_actions(session, "run-cancel") == ["agent_run.failed"]


@pytest.mark.asyncio
async def test_anyio_cancel_scope_marks_running_run_failed(session, hanging_graph) -> None:
    user = await create_run(session, "run-anyio")

    with anyio.CancelScope() as scope:
        async for chunk in stream_runtime_events(session, make_payload("run-anyio", user.id)):
            if parse_sse(chunk)[0] == "run.started":
                scope.cancel()
    assert scope.cancelled_caught

    run = await reload_run(session, "run-anyio")
    assert run.status == "failed"
    assert run.completed_at is not None
    assert await audit_actions(session, "run-anyio") == ["agent_run.failed"]


@pytest.mark.asyncio
async def test_cancel_endpoint_stops_silent_graph(session, hanging_graph):
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.api.routes.runs import cancel_run
    from app.models.user import User

    run_id = "run-stop-silent"
    user = await create_run(session, run_id)
    owner_id = user.id
    await add_children(session, run_id, ["pending"])
    started = asyncio.Event()

    async def consume():
        async for chunk in stream_runtime_events(session, make_payload(run_id, owner_id)):
            event, data = parse_sse(chunk)
            if event == "run.started":
                started.set()
            if event == "run.failed":
                return data["status"]

    task = asyncio.create_task(consume())
    await asyncio.wait_for(started.wait(), 3)
    async with async_sessionmaker(session.bind, expire_on_commit=False)() as api:
        await cancel_run(run_id, api, await api.get(User, owner_id))
    assert await asyncio.wait_for(task, 3) == "cancelled"
    assert await child_statuses(session, run_id) == ["cancelled"]
