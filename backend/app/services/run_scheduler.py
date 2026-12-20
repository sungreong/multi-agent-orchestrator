from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta, tzinfo
from zoneinfo import ZoneInfo

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.requests import Request

from app.api.routes import runs
from app.core.database import AsyncSessionLocal
from app.core.errors import ApiError
from app.models.run import AgentRun, AgentRunStep
from app.models.run_schedule import RunSchedule
from app.models.user import User, new_id, utcnow
from app.schemas.chat import UnifiedRunStreamRequest
from app.services.audit_service import write_audit
from app.services.run_service import RunService

logger = logging.getLogger(__name__)

# 빈도/부하 상한: 사용자당 개수, 최소·최대 주기, 한 번의 폴링당 실행 수.
MIN_INTERVAL_MINUTES = 60
MAX_INTERVAL_MINUTES = 7 * 24 * 60
MAX_SCHEDULES_PER_USER = 10
MAX_RUNS_PER_TICK = 5
POLL_SECONDS = 30
RUN_TIMEOUT_SECONDS = 600
LEASE_SECONDS = RUN_TIMEOUT_SECONDS + 60
MAX_CONSECUTIVE_FAILURES = 3
MAX_ERROR_LENGTH = 500

_TIME_PATTERN = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_UTC_NAMES = {"UTC", "ETC/UTC", "Z"}


def as_utc(value: datetime) -> datetime:
    """SQLite 는 tz 를 버리므로 naive 값은 UTC 로 간주한다."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def resolve_zone(name: str) -> tzinfo:
    if name.strip().upper() in _UTC_NAMES:
        return UTC
    try:
        return ZoneInfo(name.strip())
    except Exception as exc:  # ZoneInfoNotFoundError, ValueError, OSError
        raise ApiError("invalid_timezone", f"알 수 없는 타임존입니다: {name}") from exc


def normalize_schedule_fields(
    kind: str,
    interval_minutes: int | None,
    time_of_day: str | None,
    weekdays: list[int],
    timezone: str,
) -> tuple[int | None, str | None, list[int], str]:
    resolve_zone(timezone)
    if kind == "interval":
        if interval_minutes is None or not MIN_INTERVAL_MINUTES <= interval_minutes <= MAX_INTERVAL_MINUTES:
            raise ApiError(
                "invalid_interval",
                f"반복 주기는 {MIN_INTERVAL_MINUTES}분 이상 {MAX_INTERVAL_MINUTES}분 이하여야 합니다.",
            )
        return interval_minutes, None, [], timezone.strip()
    if kind == "daily":
        if not time_of_day or not _TIME_PATTERN.match(time_of_day):
            raise ApiError("invalid_time_of_day", "실행 시각은 HH:MM 형식이어야 합니다.")
        if any(day not in range(7) for day in weekdays):
            raise ApiError("invalid_weekdays", "요일은 0(월)~6(일) 범위여야 합니다.")
        return None, time_of_day, sorted(set(weekdays)), timezone.strip()
    raise ApiError("invalid_kind", "kind 는 interval 또는 daily 만 허용됩니다.")


def compute_next_run(
    *,
    kind: str,
    interval_minutes: int | None,
    time_of_day: str | None,
    weekdays: list[int],
    timezone: str,
    after: datetime,
) -> datetime:
    """`after` 이후의 첫 실행 시각(UTC). 놓친 실행은 따라잡지 않는다."""
    after = as_utc(after)
    if kind == "interval":
        return after + timedelta(minutes=interval_minutes or MIN_INTERVAL_MINUTES)
    zone = resolve_zone(timezone)
    hour, minute = (int(part) for part in (time_of_day or "00:00").split(":"))
    allowed = set(weekdays) or set(range(7))
    start = after.astimezone(zone).date()
    for offset in range(9):
        day = start + timedelta(days=offset)
        if day.weekday() not in allowed:
            continue
        candidate = datetime.combine(day, time(hour, minute), tzinfo=zone).astimezone(UTC)
        if candidate > after:
            return candidate
    raise ApiError("invalid_schedule", "다음 실행 시각을 계산할 수 없습니다.")


def _next_for(schedule: RunSchedule, after: datetime) -> datetime:
    return compute_next_run(
        kind=schedule.kind,
        interval_minutes=schedule.interval_minutes,
        time_of_day=schedule.time_of_day,
        weekdays=list(schedule.weekdays or []),
        timezone=schedule.timezone,
        after=after,
    )


def _not_found() -> ApiError:
    return ApiError("not_found", "스케줄을 찾을 수 없습니다.", 404)


class RunScheduleService:
    """스케줄 CRUD. 모든 조회/변경은 소유자 기준으로만 허용한다."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list_for_user(self, user: User) -> list[RunSchedule]:
        stmt = (
            select(RunSchedule)
            .where(RunSchedule.owner_user_id == user.id)
            .order_by(RunSchedule.created_at.desc(), RunSchedule.id)
        )
        return list((await self.session.scalars(stmt)).all())

    async def create(
        self,
        user: User,
        *,
        name: str,
        input_message: str,
        agent_version_ids: list[str],
        kind: str,
        interval_minutes: int | None,
        time_of_day: str | None,
        weekdays: list[int],
        timezone: str,
        request_id: str,
    ) -> RunSchedule:
        interval_minutes, time_of_day, weekdays, timezone = normalize_schedule_fields(
            kind, interval_minutes, time_of_day, weekdays, timezone
        )
        existing = await self.list_for_user(user)
        if len(existing) >= MAX_SCHEDULES_PER_USER:
            raise ApiError(
                "too_many_schedules",
                f"스케줄은 사용자당 최대 {MAX_SCHEDULES_PER_USER}개까지 만들 수 있습니다.",
            )
        run_service = RunService(self.session)
        resolved = await run_service.resolve_published_version_ids([], agent_version_ids, user=user)
        versions = await run_service._load_versions_by_id(resolved)
        schedule = RunSchedule(
            owner_user_id=user.id,
            name=name.strip(),
            input_message=input_message,
            agent_version_ids=resolved,
            agent_names=[versions[item].agent.name for item in resolved if item in versions],
            kind=kind,
            interval_minutes=interval_minutes,
            time_of_day=time_of_day,
            weekdays=weekdays,
            timezone=timezone,
            status="active",
        )
        schedule.next_run_at = _next_for(schedule, utcnow())
        self.session.add(schedule)
        await self.session.flush()
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="run_schedule.created",
            entity_type="run_schedule",
            entity_id=schedule.id,
            request_id=request_id,
            metadata={"kind": kind, "agent_version_ids": resolved},
        )
        await self.session.commit()
        return schedule

    async def set_status(self, user: User, schedule_id: str, status: str, request_id: str) -> RunSchedule:
        schedule = await self._owned(user, schedule_id)
        if status == "active":
            schedule.status = "active"
            schedule.consecutive_failures = 0
            schedule.next_run_at = _next_for(schedule, utcnow())
        elif status == "paused":
            schedule.status = "paused"
        else:
            raise ApiError("invalid_status", "status 는 active 또는 paused 만 허용됩니다.")
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action=f"run_schedule.{'resumed' if status == 'active' else 'paused'}",
            entity_type="run_schedule",
            entity_id=schedule.id,
            request_id=request_id,
        )
        await self.session.commit()
        return schedule

    async def delete(self, user: User, schedule_id: str, request_id: str) -> None:
        schedule = await self._owned(user, schedule_id)
        await self.session.delete(schedule)
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="run_schedule.deleted",
            entity_type="run_schedule",
            entity_id=schedule_id,
            request_id=request_id,
        )
        await self.session.commit()

    async def _owned(self, user: User, schedule_id: str) -> RunSchedule:
        schedule = await self.session.get(RunSchedule, schedule_id)
        if schedule is None or schedule.owner_user_id != user.id:
            raise _not_found()
        return schedule


@dataclass
class _Outcome:
    status: str  # success | failed | blocked
    error: str = ""
    run_id: str | None = None
    session_id: str | None = None
    pause: bool = False  # 접근 권한 상실 등 재시도해도 소용없는 경우


def _clip(text: str) -> str:
    return text[:MAX_ERROR_LENGTH]


def build_internal_request(request_id: str) -> Request:
    """create_streaming_response 가 요구하는 내부 전용 Starlette Request."""

    async def receive() -> dict:
        await asyncio.Event().wait()  # 연결 해제 신호는 절대 오지 않는다
        return {"type": "http.disconnect"}

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/internal/run-schedules/execute",
        "raw_path": b"/internal/run-schedules/execute",
        "query_string": b"",
        "headers": [],
        "scheme": "http",
        "server": ("scheduler", 0),
        "client": None,
        "state": {"request_id": request_id},
    }
    return Request(scope, receive)


async def claim_due_schedules(
    factory: async_sessionmaker[AsyncSession],
    now: datetime,
    limit: int = MAX_RUNS_PER_TICK,
) -> list[tuple[str, str]]:
    """원자적 UPDATE 로 선점한다. rowcount==1 인 프로세스만 실행 권한을 얻는다."""
    claimed: list[tuple[str, str]] = []
    async with factory() as db:
        due = list(
            (
                await db.scalars(
                    select(RunSchedule)
                    .where(
                        RunSchedule.status == "active",
                        RunSchedule.next_run_at <= now,
                        (RunSchedule.claimed_until.is_(None)) | (RunSchedule.claimed_until < now),
                    )
                    .order_by(RunSchedule.next_run_at)
                    .limit(limit)
                )
            ).all()
        )
        for schedule in due:
            token = new_id()
            try:
                next_run = _next_for(schedule, now)
            except ApiError:
                continue
            result = await db.execute(
                update(RunSchedule)
                .where(
                    RunSchedule.id == schedule.id,
                    RunSchedule.status == "active",
                    RunSchedule.next_run_at <= now,
                    (RunSchedule.claimed_until.is_(None)) | (RunSchedule.claimed_until < now),
                )
                .values(
                    claim_token=token,
                    claimed_until=now + timedelta(seconds=LEASE_SECONDS),
                    next_run_at=next_run,
                )
                .execution_options(synchronize_session=False)
            )
            await db.commit()
            if result.rowcount == 1:
                claimed.append((schedule.id, token))
    return claimed


async def _drain(response) -> None:
    async for _chunk in response.body_iterator:
        pass


async def _run_outcome(
    factory: async_sessionmaker[AsyncSession], session_id: str
) -> _Outcome:
    # 런타임이 다른 DB 세션에서 갱신하므로 새 세션으로 읽는다.
    async with factory() as db:
        run = await db.scalar(
            select(AgentRun)
            .where(AgentRun.session_id == session_id)
            .order_by(AgentRun.created_at.desc())
            .limit(1)
        )
        if run is None:
            return _Outcome("failed", "실행 기록이 생성되지 않았습니다.", session_id=session_id)
        if run.status == "completed":
            return _Outcome("success", run_id=run.id, session_id=session_id)
        error = f"실행 상태: {run.status}"
        if run.status != "blocked":
            step = await db.scalar(
                select(AgentRunStep)
                .where(AgentRunStep.run_id == run.id, AgentRunStep.step_type == "error")
                .order_by(AgentRunStep.created_at.desc())
                .limit(1)
            )
            detail = (step.metadata_json or {}).get("error") if step else None
            if detail:
                error = f"{error} - {detail}"
        status = "blocked" if run.status == "blocked" else "failed"
        return _Outcome(status, _clip(error), run_id=run.id, session_id=session_id)


async def _execute_schedule(
    factory: async_sessionmaker[AsyncSession], schedule_id: str, token: str
) -> _Outcome | None:
    async with factory() as db:
        schedule = await db.get(RunSchedule, schedule_id)
        if schedule is None:
            return _Outcome("failed", "스케줄이 삭제되었습니다.")
        if schedule.claim_token != token or schedule.status != "active":
            return None
        owner_id, name = schedule.owner_user_id, schedule.name
        message, version_ids = schedule.input_message, list(schedule.agent_version_ids or [])
        user = await db.get(User, owner_id)
        # 실행 시점마다 사용자 상태와 에이전트 접근 권한을 다시 확인한다.
        if user is None or user.status != "active":
            return _Outcome("failed", "사용자 계정이 비활성 상태입니다.", pause=True)
        request_id = f"scheduler-{schedule_id}"
        service = RunService(db)
        try:
            await service.resolve_published_version_ids([], version_ids, user=user)
        except ApiError as exc:
            return _Outcome("failed", _clip(f"에이전트 접근 불가: {exc.message}"), pause=True)
        chat = await service.create_session(user, f"[예약] {name}"[:255], request_id)
        chat_id = chat.id
        outcome: _Outcome | None = None
        try:
            payload = UnifiedRunStreamRequest(
                input_message=message,
                session_id=chat_id,
                selected_agent_version_ids=version_ids,
            )
            response = await runs.create_streaming_response(
                payload, build_internal_request(request_id), db, user
            )
            await asyncio.wait_for(_drain(response), timeout=RUN_TIMEOUT_SECONDS)
        except ApiError as exc:
            outcome = _Outcome("failed", _clip(exc.message), session_id=chat_id, pause=True)
        except TimeoutError:
            outcome = _Outcome("failed", "실행 시간이 제한을 초과했습니다.", session_id=chat_id)
        except Exception as exc:  # noqa: BLE001 - isolate each scheduled run
            logger.warning("run schedule %s failed: %s", schedule_id, type(exc).__name__)
            outcome = _Outcome(
                "failed", _clip(f"{type(exc).__name__}: {exc}"), session_id=chat_id
            )
    if outcome is None:
        return await _run_outcome(factory, chat_id)
    async with factory() as db:
        has_run = await db.scalar(select(AgentRun.id).where(AgentRun.session_id == chat_id).limit(1))
        if has_run is None:  # 실행이 만들어지지 않았다면 빈 채팅을 남기지 않는다
            await RunService(db).delete_session(await db.get(User, owner_id), chat_id, request_id)
            outcome.session_id = None
        else:
            outcome.run_id = has_run
    return outcome


async def _finalize(
    factory: async_sessionmaker[AsyncSession],
    schedule_id: str,
    token: str,
    outcome: _Outcome,
) -> None:
    async with factory() as db:
        schedule = await db.get(RunSchedule, schedule_id)
        if schedule is None or schedule.claim_token != token:
            return  # 삭제되었거나 lease 를 잃음
        failed = outcome.status != "success"
        schedule.last_run_at = utcnow()
        schedule.last_status = outcome.status
        schedule.last_error = outcome.error
        schedule.last_run_id = outcome.run_id
        schedule.last_session_id = outcome.session_id
        schedule.consecutive_failures = schedule.consecutive_failures + 1 if failed else 0
        schedule.claim_token = None
        schedule.claimed_until = None
        if failed and schedule.status == "active" and (
            outcome.pause or schedule.consecutive_failures >= MAX_CONSECUTIVE_FAILURES
        ):
            schedule.status = "paused"
            suffix = "자동 일시정지됨"
            schedule.last_error = _clip(f"{outcome.error} ({suffix})")
        await db.commit()


async def run_due_schedules(
    factory: async_sessionmaker[AsyncSession] = AsyncSessionLocal,
    now: datetime | None = None,
) -> int:
    claimed = await claim_due_schedules(factory, as_utc(now or utcnow()))
    async def execute(schedule_id: str, token: str):
        try:
            outcome = await _execute_schedule(factory, schedule_id, token)
            if outcome is None:
                return
        except Exception as exc:
            logger.exception("run schedule %s crashed", schedule_id)
            outcome = _Outcome("failed", _clip(f"{type(exc).__name__}: {exc}"))
        await _finalize(factory, schedule_id, token, outcome)

    await asyncio.gather(*(execute(sid, token) for sid, token in claimed))
    return len(claimed)


async def scheduler_loop() -> None:
    """lifespan 에서 asyncio.create_task(scheduler_loop()) 로 시작하고 종료 시 cancel 한다."""
    while True:
        try:
            await run_due_schedules()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("run scheduler tick failed")
        await asyncio.sleep(POLL_SECONDS)
