from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.exc import IntegrityError

from app.api.routes.development_requests import Actor, Session, TicketRead, board_metrics, ticket_list
from app.core.errors import ApiError
from app.models.development_request import BoardComment, BoardReaction
from app.models.development_request import DevelopmentRequest as Ticket
from app.models.user import utcnow
from app.repositories.agent_repository import AgentRepository
from app.services.release_metadata import release_identity

router = APIRouter(prefix="/api/request-board", tags=["request board"])


class TextInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    body: str = Field(min_length=1, max_length=2000)


class Inquiry(TextInput):
    title: str = Field(min_length=1, max_length=120)
    version_id: str = Field(min_length=1, max_length=36)


class Reply(TextInput):
    revision: int = Field(ge=1)


class Reaction(BaseModel):
    kind: Literal["liked", "watching"]
    enabled: bool


@router.post("/questions/{agent_id}", response_model=TicketRead, status_code=201)
async def ask(agent_id: str, payload: Inquiry, session: Session, user: Actor):
    versions = await AgentRepository(session).list_published_versions(agent_id)
    if not versions or versions[0].id != payload.version_id:
        raise ApiError("stale_release", "배포 상태가 변경됐습니다. Hub에서 현재 버전을 확인하세요.", 409)
    version = versions[0]
    ticket = Ticket(**payload.model_dump(), requester_id=user.id, requester=user.display_name,
                    agent_name=release_identity(version)["name"], version_number=version.version_number,
                    recipient_id=version.agent.owner_user_id, category="question")
    session.add(ticket)
    await session.commit()
    return ticket


@router.get("/received", response_model=list[TicketRead])
async def received(session: Session, user: Actor):
    return await ticket_list(session, Ticket.recipient_id == user.id)


@router.post("/{ticket_id}/reply")
async def reply(ticket_id: str, payload: Reply, session: Session, user: Actor):
    ticket = await session.get(Ticket, ticket_id)
    if not ticket or ticket.recipient_id != user.id or ticket.requester_id == user.id:
        raise ApiError("missing_question", "답변할 문의를 찾을 수 없습니다.", 404)
    event = dict(actor=user.display_name, actor_id=user.id, action="reply", status="done",
                 assignee=ticket.assignee, note=payload.body, at=utcnow().isoformat())
    result = await session.execute(
        update(Ticket).where(Ticket.id == ticket_id, Ticket.revision == payload.revision,
                             Ticket.status.in_(["open", "working"]))
        .values(status="done", revision=payload.revision + 1, status_revision=payload.revision + 1,
                progress=100, events=[*ticket.events, event])
    )
    if result.rowcount != 1:
        raise ApiError("stale_question", "문의가 변경됐습니다. 최신 상태를 확인하세요.", 409)
    await session.commit()
    return {"ok": True}


def my_reaction(user_id: str):
    return and_(BoardReaction.ticket_id == Ticket.id, BoardReaction.user_id == user_id)


@router.get("")
async def board(session: Session, user: Actor):
    # Public fields are explicitly selected. Never serialize the private request or its event log here.
    rows = await session.execute(
        select(Ticket.id, Ticket.title, Ticket.public_summary, Ticket.requester, Ticket.assignee,
               Ticket.status, Ticket.created_at, Ticket.updated_at, Ticket.due_date, Ticket.progress,
               Ticket.release, Ticket.category, BoardReaction.liked, BoardReaction.watching,
               BoardReaction.viewed, *board_metrics(), (Ticket.requester_id == user.id).label("own"))
        .outerjoin(BoardReaction, my_reaction(user.id))
        .where(Ticket.public_summary.is_not(None), Ticket.recipient_id.is_(None))
        .order_by(Ticket.updated_at.desc())
    )
    return [dict(row) for row in rows.mappings()]


async def public_ticket(session: Session, ticket_id: str):
    ticket = await session.get(Ticket, ticket_id)
    if not ticket or not ticket.public_summary or ticket.recipient_id:
        raise ApiError("not_found", "공개 요청을 찾을 수 없습니다.", 404)
    return ticket


@router.get("/{ticket_id}/comments")
async def comments(ticket_id: str, session: Session, user: Actor):
    await public_ticket(session, ticket_id)
    rows = await session.execute(select(BoardComment.id, BoardComment.author, BoardComment.created_at,
                                        BoardComment.body).where(BoardComment.ticket_id == ticket_id)
                                 .order_by(BoardComment.created_at, BoardComment.id))
    return [dict(row) for row in rows.mappings()]


@router.post("/{ticket_id}/comments", status_code=201)
async def comment(ticket_id: str, payload: TextInput, session: Session, user: Actor):
    await public_ticket(session, ticket_id)
    session.add(BoardComment(ticket_id=ticket_id, author=user.display_name, body=payload.body))
    await session.commit()
    return {"ok": True}


async def save_reaction(session: Session, reaction: BoardReaction):
    session.add(reaction)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise ApiError("conflict", "다른 창에서 변경했습니다. 다시 시도하세요.", 409) from exc
    return {"ok": True}


@router.put("/{ticket_id}/view")
async def view(ticket_id: str, session: Session, user: Actor):
    await public_ticket(session, ticket_id)
    reaction = await session.get(BoardReaction, (ticket_id, user.id)) or BoardReaction(
        ticket_id=ticket_id, user_id=user.id)
    reaction.viewed = True
    return await save_reaction(session, reaction)


@router.put("/{ticket_id}/reaction")
async def react(ticket_id: str, payload: Reaction, session: Session, user: Actor):
    ticket = await public_ticket(session, ticket_id)
    reaction = await session.get(BoardReaction, (ticket_id, user.id)) or BoardReaction(
        ticket_id=ticket_id, user_id=user.id)
    if payload.kind == "liked":
        reaction.liked = payload.enabled
    else:
        if payload.enabled and not reaction.watching:
            reaction.seen_revision = ticket.status_revision
        reaction.watching = payload.enabled
    return await save_reaction(session, reaction)


def notified(user_id: str):
    return or_(
        and_(Ticket.recipient_id == user_id, Ticket.requester_id != user_id, Ticket.status != "done"),
        and_(Ticket.requester_id == user_id, Ticket.recipient_id.is_not(None), Ticket.status_revision > 1),
        and_(Ticket.public_summary.is_not(None), BoardReaction.watching.is_(True)),
    )


@router.get("/notifications")
async def notifications(session: Session, user: Actor):
    rows = await session.execute(
        select(Ticket.id, Ticket.title, Ticket.status, Ticket.status_revision, Ticket.recipient_id,
               Ticket.requester_id).outerjoin(BoardReaction, my_reaction(user.id))
        .where(notified(user.id), func.coalesce(BoardReaction.seen_revision, 0) < Ticket.status_revision)
        .order_by(Ticket.updated_at.desc())
    )
    return [dict(id=r.id, title=r.title, status=r.status, revision=r.status_revision,
                 scope="watch" if not r.recipient_id else "mine" if r.requester_id == user.id else "received")
            for r in rows]


@router.put("/{ticket_id}/seen/{revision}")
async def mark_read(ticket_id: str, revision: int, session: Session, user: Actor):
    ticket = await session.scalar(select(Ticket).outerjoin(BoardReaction, my_reaction(user.id))
                                  .where(Ticket.id == ticket_id, notified(user.id),
                                         Ticket.status_revision == revision))
    if not ticket:
        raise ApiError("missing_notice", "알림을 새로 확인하세요.", 404)
    reaction = await session.get(BoardReaction, (ticket_id, user.id)) or BoardReaction(
        ticket_id=ticket_id, user_id=user.id)
    reaction.seen_revision = revision
    return await save_reaction(session, reaction)
