from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.errors import ApiError
from app.core.security import OPERATION_ROLES, get_current_user, require_operator
from app.models.agent import Agent, AgentVersion
from app.models.development_request import BoardComment, BoardReaction
from app.models.development_request import DevelopmentRequest as Ticket
from app.models.user import User, utcnow
from app.repositories.agent_repository import AgentRepository
from app.services.release_metadata import release_identity

router = APIRouter(prefix="/api", tags=["development requests"])
Session = Annotated[AsyncSession, Depends(get_session)]
Actor = Annotated[User, Depends(get_current_user)]
Admin = Annotated[User, Depends(require_operator)]


class Submission(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    version_id: str = Field(min_length=1, max_length=36)
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(min_length=1, max_length=20000)
    category: Literal["feature", "bug", "tool", "other"] = "other"
    public_summary: str | None = Field(default=None, min_length=1, max_length=1200)


class Change(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    revision: int = Field(ge=1)
    action: Literal["start", "note", "complete", "reject", "reopen", "assign", "plan", "link", "priority"]
    priority: Literal["urgent", "high", "normal", "low"] | None = None
    due_date: date | None = None
    progress: int | None = Field(default=None, ge=0, le=99)
    release_id: str | None = Field(default=None, max_length=36)
    note: str = Field(default="", max_length=2000)
    assignee_id: str | None = Field(default=None, max_length=36)


class TicketRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    requester: str
    agent_name: str
    version_number: int
    title: str
    body: str
    category: str
    priority: str
    likes: int = 0
    views: int = 0
    comments: int = 0
    last_comment_at: datetime | None = None
    recipient_id: str | None
    public_summary: str | None
    progress: int | None
    due_date: date | None
    release: str | None
    status: str
    assignee_id: str | None
    assignee: str | None
    revision: int
    events: list[dict]
    created_at: datetime
    updated_at: datetime


@router.post("/development-requests", response_model=TicketRead, status_code=201)
async def submit(payload: Submission, session: Session, user: Actor):
    row = (await session.execute(
        select(Agent.name, AgentVersion.version_number)
        .join(AgentVersion, Agent.id == AgentVersion.agent_id)
        .where(AgentVersion.id == payload.version_id, AgentVersion.lifecycle_status == "draft",
               Agent.owner_user_id == user.id, Agent.status != "archived")
    )).one_or_none()
    if not row:
        raise ApiError("invalid_draft", "본인의 현재 초안에서 다시 요청하세요.", 404)
    ticket = Ticket(**payload.model_dump(), requester_id=user.id, requester=user.display_name,
                    agent_name=row.name, version_number=row.version_number)
    session.add(ticket)
    await session.commit()
    return ticket


def board_metrics():
    def count_reactions(flag, name):
        return select(func.count()).select_from(BoardReaction).where(
            BoardReaction.ticket_id == Ticket.id, flag.is_(True)
        ).correlate(Ticket).scalar_subquery().label(name)

    def comment_stat(expression, name):
        return select(expression).select_from(BoardComment).where(
            BoardComment.ticket_id == Ticket.id
        ).correlate(Ticket).scalar_subquery().label(name)

    return (count_reactions(BoardReaction.liked, "likes"), count_reactions(BoardReaction.viewed, "views"),
            comment_stat(func.count(), "comments"), comment_stat(func.max(BoardComment.created_at), "last_comment_at"))


async def ticket_list(session: Session, *conditions):
    rows = await session.execute(select(Ticket, *board_metrics()).where(*conditions).order_by(Ticket.updated_at.desc()))
    return [TicketRead.model_validate(row[0]).model_copy(update={
        key: row._mapping[key] for key in ("likes", "views", "comments", "last_comment_at")
    }) for row in rows]


@router.get("/development-requests", response_model=list[TicketRead])
async def mine(session: Session, user: Actor):
    return await ticket_list(session, Ticket.requester_id == user.id)


@router.get("/admin/development-requests", response_model=list[TicketRead])
async def queue(session: Session, admin: Admin):
    return await ticket_list(session)


@router.get("/admin/development-requests/count")
async def pending_count(session: Session, admin: Admin) -> int:
    return await session.scalar(select(func.count()).select_from(Ticket).where(Ticket.status == "open"))


TRANSITIONS = {
    "open": {"priority": "open", "start": "working", "assign": "working", "reject": "rejected", "note": "open"},
    "working": {"priority": "working", "plan": "working", "assign": "working", "note": "working", "complete": "done", "reject": "rejected"},
    "done": {"reopen": "open", "link": "done"},
    "rejected": {"reopen": "open"},
}


@router.patch("/admin/development-requests/{ticket_id}", response_model=TicketRead)
async def change(ticket_id: str, payload: Change, session: Session, admin: Admin):
    ticket = await session.get(Ticket, ticket_id)
    if not ticket:
        raise ApiError("missing_request", "개발 요청을 찾을 수 없습니다.", 404)
    conflict = ApiError("stale_request", "다른 관리자가 변경했습니다. 최신 상태를 확인하세요.", 409)
    if ticket.revision != payload.revision:
        raise conflict
    target = TRANSITIONS[ticket.status].get(payload.action)
    if not target:
        raise ApiError("invalid_transition", "현재 상태에서는 처리할 수 없습니다.", 409)
    if payload.action in {"complete", "reject", "reopen", "note"} and not payload.note:
        raise ApiError("missing_note", "요청자에게 전달할 내용을 입력하세요.")
    assignee_id, assignee = ticket.assignee_id, ticket.assignee
    if payload.action in {"start", "assign"}:
        person = admin if payload.action == "start" else (
            await session.get(User, payload.assignee_id) if payload.assignee_id else None
        )
        if not person or person.role not in OPERATION_ROLES or person.status != "active":
            raise ApiError("invalid_assignee", "활성 운영자 또는 관리자를 지정하세요.")
        assignee_id, assignee = person.id, person.display_name
    elif payload.action == "reopen":
        assignee_id, assignee = None, None
    fields = {}
    if target != ticket.status:
        fields["status_revision"] = payload.revision + 1
    if payload.action == "priority":
        if not payload.priority:
            raise ApiError("missing_priority", "우선순위를 선택하세요.")
        fields["priority"] = payload.priority
    elif payload.action == "plan":
        if payload.progress is None:
            raise ApiError("missing_progress", "진행률을 입력하세요.")
        fields.update(progress=payload.progress, due_date=payload.due_date)
    elif payload.action == "reopen" or target == "rejected":
        fields.update(progress=None, due_date=None, release=None)
    elif target == "done":
        fields.update(progress=100)
        if payload.action == "link" and not payload.release_id:
            raise ApiError("missing_release", "운영 버전을 선택하세요.")
        if payload.release_id:
            versions = await AgentRepository(session).list_published_versions()
            version = next((v for v in versions if v.id == payload.release_id), None)
            if not version:
                raise ApiError("invalid_release", "현재 Hub에 배포된 버전만 연결할 수 있습니다.")
            fields["release"] = f"{release_identity(version)['name']} v{version.version_number}"
    event = dict(actor=admin.display_name, actor_id=admin.id, action=payload.action,
                 status=target, assignee=assignee, note=payload.note, at=utcnow().isoformat())
    if payload.action == "plan":
        event["note"] = f"진행률 {payload.progress}% · 예정일 {payload.due_date or '미정'}\n{payload.note}".strip()
    if payload.action == "priority":
        level = {"urgent": "긴급", "high": "높음", "normal": "보통", "low": "낮음"}[payload.priority]
        event["note"] = f"우선순위 {level}"
    if fields.get("release"):
        event["note"] = f"{fields['release']} 연결\n{payload.note}".strip()
    result = await session.execute(
        update(Ticket).where(Ticket.id == ticket_id, Ticket.revision == payload.revision)
        .values(revision=payload.revision + 1, status=target, assignee_id=assignee_id, assignee=assignee,
                events=[*ticket.events, event], **fields)
    )
    if result.rowcount != 1:
        raise conflict
    await session.commit()
    await session.refresh(ticket)
    return ticket
