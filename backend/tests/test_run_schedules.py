from __future__ import annotations

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.routes import runs
from app.core.errors import ApiError
from app.models.agent import Agent, AgentVersion
from app.models.chat import ChatSession
from app.models.run_schedule import RunSchedule
from app.services import run_scheduler
from app.services.run_scheduler import (
    MAX_CONSECUTIVE_FAILURES,
    MAX_SCHEDULES_PER_USER,
    RunScheduleService,
    build_internal_request,
    claim_due_schedules,
    compute_next_run,
    run_due_schedules,
)


async def _owner_version(session, user, name="예약 에이전트") -> AgentVersion:
    agent = Agent(owner_user_id=user.id, name=name)
    session.add(agent)
    await session.flush()
    version = AgentVersion(agent_id=agent.id, system_prompt="답하세요.")
    session.add(version)
    await session.commit()
    return version


async def _create(session, user, version, **overrides) -> RunSchedule:
    params = {
        "name": "아침 요약",
        "input_message": "오늘 할 일을 요약해줘",
        "agent_version_ids": [version.id],
        "kind": "interval",
        "interval_minutes": 60,
        "time_of_day": None,
        "weekdays": [],
        "timezone": "UTC",
        "request_id": "test",
    }
    params.update(overrides)
    return await RunScheduleService(session).create(user, **params)


async def _make_due(factory, schedule_id) -> None:
    async with factory() as db:
        row = await db.get(RunSchedule, schedule_id)
        row.next_run_at = datetime.now(UTC) - timedelta(minutes=1)
        await db.commit()


@pytest.fixture()
def factory(session):
    return async_sessionmaker(session.bind, expire_on_commit=False)


@pytest.fixture()
def fake_runs(monkeypatch):
    state = {"status": "completed", "raise": None, "calls": 0}

    async def fake_stream(payload, request, db, user):
        state["calls"] += 1
        assert request.state.request_id.startswith("scheduler-")
        assert not await request.is_disconnected()
        if state["raise"]:
            raise state["raise"]
        from app.models.run import AgentRun

        db.add(
            AgentRun(
                session_id=payload.session_id,
                user_id=user.id,
                status=state["status"],
                input_message=payload.input_message,
            )
        )
        await db.commit()

        async def body():
            yield b"event: run.completed\ndata: {}\n\n"

        return StreamingResponse(body(), media_type="text/event-stream")

    monkeypatch.setattr(runs, "create_streaming_response", fake_stream)
    return state


def test_compute_next_run_daily_utc_with_weekdays() -> None:
    after = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)  # 일요일
    kwargs = {"kind": "daily", "interval_minutes": None, "timezone": "UTC", "after": after}
    assert compute_next_run(time_of_day="11:30", weekdays=[], **kwargs) == datetime(
        2026, 12, 20, 11, 30, tzinfo=UTC
    )
    assert compute_next_run(time_of_day="09:00", weekdays=[], **kwargs) == datetime(
        2026, 12, 21, 9, 0, tzinfo=UTC
    )
    # 월요일(0)만 허용
    assert compute_next_run(time_of_day="11:30", weekdays=[0], **kwargs) == datetime(
        2026, 12, 21, 11, 30, tzinfo=UTC
    )


def test_compute_next_run_respects_timezone() -> None:
    try:
        ZoneInfo("Asia/Seoul")
    except KeyError:
        pytest.skip("tzdata 없음")
    after = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)  # 서울 19:00
    result = compute_next_run(
        kind="daily", interval_minutes=None, time_of_day="09:00",
        weekdays=[], timezone="Asia/Seoul", after=after,
    )
    assert result == datetime(2026, 12, 21, 0, 0, tzinfo=UTC)


def test_internal_request_has_request_id() -> None:
    assert build_internal_request("scheduler-x").state.request_id == "scheduler-x"


async def test_create_validates_frequency_timezone_and_access(session, scenario_users) -> None:
    user, admin = scenario_users
    version = await _owner_version(session, user)
    service = RunScheduleService(session)
    base = {
        "name": "n", "input_message": "m", "agent_version_ids": [version.id], "kind": "interval",
        "interval_minutes": 60, "time_of_day": None, "weekdays": [], "timezone": "UTC", "request_id": "t",
    }
    with pytest.raises(ApiError) as too_often:
        await service.create(user, **{**base, "interval_minutes": 5})
    assert too_often.value.code == "invalid_interval"
    with pytest.raises(ApiError) as bad_zone:
        await service.create(user, **{**base, "timezone": "Mars/Base"})
    assert bad_zone.value.code == "invalid_timezone"
    with pytest.raises(ApiError) as bad_time:
        await service.create(user, **{**base, "kind": "daily", "time_of_day": "25:00"})
    assert bad_time.value.code == "invalid_time_of_day"
    with pytest.raises(ApiError):  # 다른 사용자의 초안 에이전트는 사용 불가
        await service.create(admin, **base)
    assert await service.list_for_user(user) == []


async def test_create_caps_schedules_per_user(session, scenario_users) -> None:
    user, _ = scenario_users
    version = await _owner_version(session, user)
    for _ in range(MAX_SCHEDULES_PER_USER):
        await _create(session, user, version)
    with pytest.raises(ApiError) as exc:
        await _create(session, user, version)
    assert exc.value.code == "too_many_schedules"


async def test_pause_delete_are_owner_scoped(session, scenario_users) -> None:
    user, admin = scenario_users
    version = await _owner_version(session, user)
    schedule = await _create(session, user, version)
    service = RunScheduleService(session)
    with pytest.raises(ApiError) as exc:
        await service.set_status(admin, schedule.id, "paused", "t")
    assert exc.value.status_code == 404
    paused = await service.set_status(user, schedule.id, "paused", "t")
    assert paused.status == "paused"
    resumed = await service.set_status(user, schedule.id, "active", "t")
    assert resumed.status == "active" and resumed.next_run_at is not None
    await service.delete(user, schedule.id, "t")
    assert await service.list_for_user(user) == []


async def test_claim_is_exclusive_and_skips_paused(session, factory, scenario_users) -> None:
    user, _ = scenario_users
    version = await _owner_version(session, user)
    schedule = await _create(session, user, version)
    paused = await _create(session, user, version, name="멈춤")
    await RunScheduleService(session).set_status(user, paused.id, "paused", "t")
    await _make_due(factory, schedule.id)
    await _make_due(factory, paused.id)

    now = datetime.now(UTC)
    first = await claim_due_schedules(factory, now)
    second = await claim_due_schedules(factory, now)
    assert [item[0] for item in first] == [schedule.id]
    assert second == []


async def test_run_due_executes_in_fresh_session_and_records_outcome(
    session, factory, scenario_users, fake_runs
) -> None:
    user, _ = scenario_users
    version = await _owner_version(session, user)
    schedule = await _create(session, user, version)
    await _make_due(factory, schedule.id)

    assert await run_due_schedules(factory) == 1
    assert fake_runs["calls"] == 1
    async with factory() as db:
        row = await db.get(RunSchedule, schedule.id)
        assert row.last_status == "success"
        assert row.last_session_id and row.last_run_id
        assert row.claim_token is None and row.consecutive_failures == 0
        chat = await db.get(ChatSession, row.last_session_id)
        assert chat.owner_user_id == user.id and chat.title.startswith("[예약]")
        assert as_aware(row.next_run_at) > datetime.now(UTC)
    # 곧바로 다시 돌려도 중복 실행되지 않는다.
    assert await run_due_schedules(factory) == 0
    assert fake_runs["calls"] == 1


def as_aware(value: datetime) -> datetime:
    return run_scheduler.as_utc(value)


async def test_repeated_failures_auto_pause(session, factory, scenario_users, fake_runs) -> None:
    user, _ = scenario_users
    version = await _owner_version(session, user)
    schedule = await _create(session, user, version)
    fake_runs["status"] = "failed"
    for _ in range(MAX_CONSECUTIVE_FAILURES):
        await _make_due(factory, schedule.id)
        assert await run_due_schedules(factory) == 1
    async with factory() as db:
        row = await db.get(RunSchedule, schedule.id)
        assert row.status == "paused" and row.last_status == "failed"
        assert row.consecutive_failures == MAX_CONSECUTIVE_FAILURES
        assert "자동 일시정지" in row.last_error


async def test_inactive_user_pauses_without_running(
    session, factory, scenario_users, fake_runs
) -> None:
    user, _ = scenario_users
    version = await _owner_version(session, user)
    schedule = await _create(session, user, version)
    user.status = "inactive"
    await session.commit()
    await _make_due(factory, schedule.id)

    assert await run_due_schedules(factory) == 1
    assert fake_runs["calls"] == 0
    async with factory() as db:
        row = await db.get(RunSchedule, schedule.id)
        assert row.status == "paused" and row.last_status == "failed"


async def test_revoked_agent_access_pauses_and_leaves_no_empty_chat(
    session, factory, scenario_users, fake_runs
) -> None:
    user, _ = scenario_users
    version = await _owner_version(session, user)
    schedule = await _create(session, user, version)
    agent = await session.get(Agent, version.agent_id)
    agent.status = "archived"
    await session.commit()
    await _make_due(factory, schedule.id)

    assert await run_due_schedules(factory) == 1
    assert fake_runs["calls"] == 0
    async with factory() as db:
        row = await db.get(RunSchedule, schedule.id)
        assert row.status == "paused"
        assert "접근 불가" in row.last_error
        assert (await db.scalars(select(ChatSession))).all() == []


async def test_stream_exception_is_recorded_and_cleans_empty_chat(
    session, factory, scenario_users, fake_runs
) -> None:
    user, _ = scenario_users
    version = await _owner_version(session, user)
    schedule = await _create(session, user, version)
    fake_runs["raise"] = RuntimeError("runtime down")
    await _make_due(factory, schedule.id)

    assert await run_due_schedules(factory) == 1
    async with factory() as db:
        row = await db.get(RunSchedule, schedule.id)
        assert row.status == "active" and row.consecutive_failures == 1
        assert "runtime down" in row.last_error
        assert row.last_session_id is None
        assert (await db.scalars(select(ChatSession))).all() == []


async def test_scheduler_drains_runtime_and_reads_committed_session(session, factory, scenario_users, monkeypatch):
    from app.agent_runtime.events import stream_runtime_events
    from app.services.runtime_client import RuntimeClient

    async def in_process(self, payload):
        async with factory() as runtime_db:
            async for chunk in stream_runtime_events(runtime_db, payload):
                yield chunk

    monkeypatch.setattr(RuntimeClient, "stream_run", in_process)
    user, _ = scenario_users
    version = await _owner_version(session, user)
    schedule = await _create(session, user, version)
    await _make_due(factory, schedule.id)
    assert await run_due_schedules(factory) == 1
    async with factory() as db:
        saved = await db.get(RunSchedule, schedule.id)
        assert saved.last_status == "success", saved.last_error
        assert saved.last_run_id and saved.last_session_id
