from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import Field
from sqlalchemy import and_, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from app.core.database import get_session
from app.core.security import OPERATION_ROLES, get_current_user, require_operator
from app.models.incident import Incident, IncidentRead, ServiceNotice
from app.models.user import User
from app.services.incident_service import (
    Change, Input, Report, chat_context, create_incident, missing, update_incident,
)

router = APIRouter(prefix="/api", tags=["operational incidents"])
Session = Annotated[AsyncSession, Depends(get_session)]
Actor = Annotated[User, Depends(get_current_user)]
Admin = Annotated[User, Depends(require_operator)]


class Announcement(Input):
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(min_length=1, max_length=3000)
    category: Literal["outage", "maintenance", "update"]


def access(user: User):
    if user.role in OPERATION_ROLES:
        return True
    return or_(Incident.reporter_id == user.id, Incident.creator_id == user.id)


def summary(item: Incident, user: User):
    return dict(id=item.id, title=item.title, category=item.category, priority=item.priority,
                agent_name=item.agent_name, version_number=item.version_number, status=item.status,
                created_at=item.created_at, assignee=item.assignee, assigned=item.assignee_id == user.id,
                reported=item.reporter_id == user.id, received=item.creator_id == user.id,
                notice_revision=item.revision if user.role in OPERATION_ROLES else item.public_revision)


async def get_issue(db: AsyncSession, user: User, issue_id: str):
    issue = await db.scalar(select(Incident).where(Incident.id == issue_id, access(user)))
    if not issue:
        raise missing()
    return issue


@router.get("/incidents/runs/{run_id}")
async def targets(run_id: str, session: Session, user: Actor):
    run, agents = await chat_context(session, user, run_id)
    return dict(targets=[{k: v for k, v in t.items() if k != "owner"} for t in agents],
                question=run.input_message, answer=run.final_answer)


@router.post("/incidents", status_code=201)
async def report(payload: Report, session: Session, user: Actor):
    item = await create_incident(session, user, payload)
    return summary(item, user)


@router.get("/incidents")
async def incidents(session: Session, user: Actor):
    rows = await session.execute(select(Incident, IncidentRead.revision)
        .options(defer(Incident.events), defer(Incident.evidence), defer(Incident.description))
        .outerjoin(IncidentRead, and_(IncidentRead.incident_id == Incident.id, IncidentRead.user_id == user.id))
        .where(access(user)).order_by(Incident.status == "closed", Incident.priority, Incident.created_at, Incident.id))
    results = []
    for item, seen in rows:
        row = summary(item, user)
        row["unread"] = (seen or 0) < row["notice_revision"] and (not row["reported"] or row["notice_revision"] > 1)
        results.append(row)
    return results


@router.get("/incidents/{issue_id}")
async def detail(issue_id: str, session: Session, user: Actor):
    item = await get_issue(session, user, issue_id)
    return dict(**summary(item, user), revision=item.revision, occurred_at=item.occurred_at,
                agent_id=item.agent_id, version_id=item.version_id, reporter=item.reporter,
                description=item.description, impact=item.impact, first_response_at=item.first_response_at,
                evidence=item.evidence, events=[
                    {k: v for k, v in e.items() if k != "actor_id"}
                    for e in item.events if user.role == "admin" or (
                        e["action"] != "internal" and (e["action"] != "team" or user.role == "operator")
                    )
                ])


@router.put("/incidents/{issue_id}/seen/{revision}")
async def seen(issue_id: str, revision: int, session: Session, user: Actor):
    item = await get_issue(session, user, issue_id)
    if revision != summary(item, user)["notice_revision"]:
        return {"ok": False}
    marker = await session.get(IncidentRead, (item.id, user.id))
    if not marker:
        marker = IncidentRead(incident_id=item.id, user_id=user.id)
        session.add(marker)
    marker.revision = revision
    try:
        await session.commit()
    except IntegrityError:
        await session.rollback()
        return {"ok": False}
    return {"ok": True}


@router.patch("/incidents/{issue_id}")
async def process(issue_id: str, payload: Change, session: Session, user: Actor):
    issue = await get_issue(session, user, issue_id)
    next_revision = summary(issue, user)["notice_revision"] + 1
    await update_incident(session, issue, user, payload)
    await seen(issue_id, next_revision, session, user)
    return {"ok": True}


@router.get("/service-notices")
async def notices(session: Session, user: Actor):
    rows = await session.execute(select(ServiceNotice.id, ServiceNotice.title, ServiceNotice.body,
                                        ServiceNotice.category, ServiceNotice.created_at)
                                 .where(ServiceNotice.active.is_(True)).order_by(ServiceNotice.created_at.desc()))
    return [dict(row) for row in rows.mappings()]


@router.post("/admin/service-notices", status_code=201)
async def announce(payload: Announcement, session: Session, admin: Admin):
    notice = ServiceNotice(**payload.model_dump(), author_id=admin.id)
    session.add(notice)
    await session.commit()
    return {"id": notice.id}


@router.delete("/admin/service-notices/{notice_id}")
async def withdraw(notice_id: str, session: Session, admin: Admin):
    notice = await session.get(ServiceNotice, notice_id)
    if not notice:
        raise missing()
    notice.active = False
    await session.commit()
    return {"ok": True}
