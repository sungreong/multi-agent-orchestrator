from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import case
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import get_current_user, get_request_id
from app.core.errors import ApiError
from app.models.chat import ChatMessage, ChatSession
from app.models.user import User
from app.schemas.agent import AgentCard
from app.schemas.chat import (
    ChatSessionBulkDelete,
    ChatSessionBulkDeleteRead,
    ChatMessageRead,
    ChatSessionAgentsRead,
    ChatSessionCreate,
    ChatSessionRead,
)
from app.schemas.common import MessageResponse
from app.services.run_service import RunService

router = APIRouter(prefix="/api/chat-sessions", tags=["chat-sessions"])


@router.post("", response_model=ChatSessionRead)
async def create_chat_session(
    payload: ChatSessionCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> ChatSession:
    return await RunService(session).create_session(user, payload.title, get_request_id(request))


@router.get("", response_model=list[ChatSessionRead])
async def list_chat_sessions(
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> list[ChatSessionRead]:
    stmt = (
        select(ChatSession)
        .where(ChatSession.owner_user_id == user.id)
        .order_by(ChatSession.updated_at.desc())
    )
    chat_sessions = list((await session.scalars(stmt)).all())
    agents_by_session = await RunService(session).list_latest_agent_cards_by_session_ids(
        [item.id for item in chat_sessions],
        user=user,
    )
    return [
        ChatSessionRead.model_validate(item).model_copy(
            update={
                "selected_agents": [
                    AgentCard.model_validate(agent)
                    for agent in agents_by_session.get(item.id, [])
                ]
            }
        )
        for item in chat_sessions
    ]


@router.get("/{session_id}/messages", response_model=list[ChatMessageRead])
async def list_chat_messages(
    session_id: str,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> list[ChatMessage]:
    chat_session = await session.get(ChatSession, session_id)
    if chat_session is None or chat_session.owner_user_id != user.id:
        raise ApiError("not_found", "Chat session not found", status_code=404)
    role_order = case((ChatMessage.role == "user", 0), (ChatMessage.role == "assistant", 1), else_=2)
    stmt = (
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.asc(), role_order.asc(), ChatMessage.id.asc())
    )
    return list((await session.scalars(stmt)).all())


@router.get("/{session_id}/agents", response_model=ChatSessionAgentsRead)
async def list_chat_session_agents(
    session_id: str,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> ChatSessionAgentsRead:
    selection = await RunService(session).get_reconciled_chat_session_agents(user, session_id)
    return ChatSessionAgentsRead(
        selected_agents=[
            AgentCard.model_validate(agent)
            for agent in selection["selected_agents"]
        ],
        notices=selection["notices"],
    )


@router.post("/bulk-delete", response_model=ChatSessionBulkDeleteRead)
async def bulk_delete_chat_sessions(
    payload: ChatSessionBulkDelete,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> ChatSessionBulkDeleteRead:
    service = RunService(session)
    if payload.delete_all:
        deleted_ids = await service.delete_all_sessions(user, get_request_id(request))
    else:
        deleted_ids = await service.delete_sessions(user, payload.session_ids, get_request_id(request))
    return ChatSessionBulkDeleteRead(
        message="Chat sessions deleted",
        deleted_count=len(deleted_ids),
        deleted_session_ids=deleted_ids,
    )


@router.delete("/{session_id}", response_model=MessageResponse)
async def delete_chat_session(
    session_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> MessageResponse:
    await RunService(session).delete_session(user, session_id, get_request_id(request))
    return MessageResponse(message="Chat session deleted")
