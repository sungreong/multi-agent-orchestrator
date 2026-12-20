from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.core.security import OPERATION_ROLES
from app.models.agent import Agent, AgentVersion, PublishRequest
from app.models.incident import Incident
from app.models.run import AgentRun, AgentRunAgent, AgentRunStep
from app.models.user import User, utcnow
from app.repositories.agent_repository import AgentRepository
from app.services.release_metadata import release_identity


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class Report(Input):
    agent_id: str = Field(min_length=1, max_length=36)
    version_id: str = Field(min_length=1, max_length=36)
    run_id: str | None = Field(default=None, min_length=1, max_length=36)
    category: Literal["answer", "search", "tool", "slow", "outage", "access", "other"]
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=1, max_length=4000)
    impact: str = Field(min_length=1, max_length=500)
    consent: bool = Field(default=False, strict=True)


class Change(Input):
    revision: int = Field(ge=1)
    action: Literal["start", "assign", "priority", "note", "internal", "team", "resolve", "confirm", "reopen"]
    note: str = Field(default="", max_length=2000)
    priority: Literal["P1", "P2", "P3", "P4"] | None = None
    assignee_id: str | None = Field(default=None, max_length=36)
    cause: str = Field(default="", max_length=2000)
    verification: str = Field(default="", max_length=2000)
    release_id: str | None = Field(default=None, max_length=36)
    no_release: bool = False


def missing():
    return ApiError("incident_not_found", "해당 기록을 찾을 수 없습니다.", 404)


async def chat_context(db: AsyncSession, user: User, run_id: str):
    run = await db.scalar(select(AgentRun).where(
        AgentRun.id == run_id, AgentRun.user_id == user.id, AgentRun.session_id.is_not(None)))
    if not run:
        raise missing()
    rows = await db.execute(
        select(AgentRunAgent, AgentVersion, Agent)
        .join(AgentVersion, AgentVersion.id == AgentRunAgent.agent_version_id)
        .join(Agent, Agent.id == AgentVersion.agent_id)
        .where(AgentRunAgent.run_id == run_id, AgentRunAgent.routed.is_(True))
        .order_by(AgentRunAgent.execution_order)
    )
    targets = []
    for link, version, agent in rows:
        snap = link.snapshot_json
        if snap.get("purpose") not in ("chat", "legacy", None) or snap.get("lifecycle_status") != "published":
            continue
        targets.append(dict(agent_id=agent.id, version_id=version.id, name=snap["agent_name"],
                            version_number=version.version_number, owner=agent.owner_user_id,
                            model=(snap.get("runtime_model") or {}).get("effective_model_name") or snap.get("model_name")))
    if not targets:
        raise missing()
    return run, targets


async def create_incident(db: AsyncSession, user: User, data: Report):
    occurred = utcnow()
    evidence = {"consent": False}
    if data.run_id:
        run, targets = await chat_context(db, user, data.run_id)
        target = next((t for t in targets if t["version_id"] == data.version_id and t["agent_id"] == data.agent_id), None)
        if not target:
            raise missing()
        occurred = run.created_at
        steps = (await db.scalars(select(AgentRunStep).where(
            AgentRunStep.run_id == run.id, AgentRunStep.agent_version_id == data.version_id
        ).order_by(AgentRunStep.created_at))).all()
        duration = None
        if run.completed_at and run.started_at:
            duration = max(0, round((run.completed_at - run.started_at).total_seconds() * 1000))
        tools = [s.metadata_json.get("tool_name") for s in steps if s.step_type == "tool_execution"]
        evidence.update(run_id=run.id, model=target["model"], duration_ms=duration, status=run.status,
                        tools=sorted({name for name in tools if isinstance(name, str)}),
                        errors=sorted({s.error_code for s in steps if s.error_code}))
        if data.consent:
            evidence.update(consent=True, question=run.input_message, answer=run.final_answer,
                            trace=[dict(step=s.step_type, status=s.status, latency_ms=s.latency_ms) for s in steps])
    else:
        versions = await AgentRepository(db).list_published_versions(data.agent_id)
        if not versions or versions[0].id != data.version_id:
            raise ApiError("stale_release", "배포 상태가 변경됐습니다. Hub에서 다시 선택하세요.", 409)
        version = versions[0]
        target = dict(name=release_identity(version)["name"], version_number=version.version_number,
                      owner=version.agent.owner_user_id)
    record = Incident(**data.model_dump(exclude={"run_id", "consent"}), reporter_id=user.id,
                      reporter=user.display_name, creator_id=target["owner"], agent_name=target["name"],
                      version_number=target["version_number"], occurred_at=occurred, evidence=evidence,
                      priority="P2" if data.category in {"outage", "access"} else "P3")
    db.add(record)
    await db.commit()
    return record


async def approved_fix(db: AsyncSession, issue: Incident, release_id: str):
    version = await db.scalar(select(AgentVersion).join(Agent, Agent.id == AgentVersion.agent_id)
                              .join(PublishRequest, PublishRequest.agent_version_id == AgentVersion.id)
                              .where(Agent.id == issue.agent_id, Agent.current_published_version_id == release_id,
                                     Agent.status == "published", Agent.visibility == "official",
                                     AgentVersion.id == release_id, AgentVersion.lifecycle_status == "published",
                                     PublishRequest.agent_id == issue.agent_id, PublishRequest.status == "approved",
                                     PublishRequest.reviewed_at >= issue.occurred_at))
    if not version or release_id == issue.version_id:
        raise ApiError("invalid_fix", "발생 이후 승인된 동일 에이전트의 다른 운영 버전만 연결할 수 있습니다.", 409)
    return dict(id=version.id, number=version.version_number)


async def update_incident(db: AsyncSession, issue: Incident, user: User, change: Change):
    action = change.action
    if action in {"confirm", "reopen"}:
        allowed = issue.reporter_id == user.id
    elif action == "internal":
        allowed = user.role == "admin"
    elif action == "note":
        allowed = user.role in OPERATION_ROLES or user.id == issue.creator_id
    else:
        allowed = user.role in OPERATION_ROLES
    if not allowed:
        raise ApiError("forbidden", "이 작업에 대한 권한이 없습니다.", 403)
    conflict = ApiError("stale_incident", "처리 상태가 변경됐습니다. 최신 내용을 확인하세요.", 409)
    if issue.revision != change.revision:
        raise conflict
    states = {
        "open": {"priority", "assign", "start", "note", "internal"},
        "working": {"priority", "assign", "note", "internal", "resolve"},
        "verifying": {"confirm", "reopen", "internal"},
        "closed": {"internal"},
    }
    if action != "team" and action not in states[issue.status]:
        raise conflict
    if action in {"priority", "note", "internal", "team", "resolve", "reopen"} and not change.note:
        raise ApiError("missing_note", "사유 또는 처리 내용을 입력하세요.")
    now = utcnow()
    fields = dict(revision=issue.revision + 1)
    event = dict(action=action, actor=user.display_name, actor_id=user.id, at=now.isoformat(), note=change.note)
    if action not in {"internal", "team"}:
        fields["public_revision"] = issue.public_revision + 1
    if action in {"start", "assign"}:
        person = user if action == "start" else (
            await db.get(User, change.assignee_id) if change.assignee_id else None)
        if not person or person.role not in OPERATION_ROLES or person.status != "active":
            raise ApiError("invalid_assignee", "활성 운영자 또는 관리자를 선택하세요.")
        fields.update(assignee_id=person.id, assignee=person.display_name, status="working")
        event.update(assignee=person.display_name)
    elif action == "priority":
        if not change.priority or change.priority == issue.priority:
            raise ApiError("invalid_priority", "변경할 우선순위를 선택하세요.")
        fields["priority"] = change.priority
        event.update(before=issue.priority, after=change.priority)
    elif action == "resolve":
        if not change.cause or not change.verification or bool(change.release_id) == change.no_release:
            raise ApiError("missing_resolution", "원인, 검증 결과와 배포 여부를 입력하세요.")
        release = await approved_fix(db, issue, change.release_id) if change.release_id else None
        event.update(cause=change.cause, verification=change.verification, release=release)
        fields["status"] = "verifying"
    elif action == "confirm":
        fields["status"] = "closed"
    elif action == "reopen":
        fields["status"] = "working"
    if action in {"start", "assign", "note"} and not issue.first_response_at and user.id != issue.reporter_id:
        fields["first_response_at"] = now
    result = await db.execute(update(Incident)
        .where(Incident.id == issue.id, Incident.revision == change.revision)
        .values(**fields, events=[*issue.events, event]))
    if result.rowcount != 1:
        raise conflict
    await db.commit()
