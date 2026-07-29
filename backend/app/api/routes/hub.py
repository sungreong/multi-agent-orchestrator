from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.database import get_session
from app.core.errors import ApiError
from app.core.security import get_current_user
from app.models.agent import AgentVersion
from app.models.run import AgentRunAgent
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCard

router = APIRouter(prefix="/api/hub", tags=["hub"])


def to_card(agent, usage_count: int = 0) -> AgentCard | None:
    version = next((item for item in agent.versions if item.id == agent.current_published_version_id), None)
    if version is None or version.lifecycle_status != "published":
        return None
    return AgentCard(
        agent_id=agent.id,
        version_id=version.id,
        name=agent.name,
        short_description=agent.short_description,
        long_description=agent.long_description,
        creator_department=None,
        version_number=version.version_number,
        model_name=version.model_name,
        usage_count=usage_count,
        published_at=version.updated_at,
        source="hub",
        lifecycle_status=version.lifecycle_status,
        visibility=agent.visibility,
        status=agent.status,
    )


async def agent_usage_counts(session: AsyncSession, agent_ids: list[str]) -> dict[str, int]:
    if not agent_ids:
        return {}
    rows = await session.execute(
        select(AgentVersion.agent_id, func.count(AgentRunAgent.id))
        .join(AgentRunAgent, AgentRunAgent.agent_version_id == AgentVersion.id)
        .where(AgentVersion.agent_id.in_(agent_ids))
        .group_by(AgentVersion.agent_id)
    )
    return {agent_id: int(count) for agent_id, count in rows.all()}


@router.get("/agents", response_model=list[AgentCard])
async def list_hub_agents(
    session: AsyncSession = Depends(get_session),
    _user: User = Depends(get_current_user),
) -> list[AgentCard]:
    agents = await AgentRepository(session).list_published()
    usage_counts = await agent_usage_counts(session, [agent.id for agent in agents])
    cards = [to_card(agent, usage_counts.get(agent.id, 0)) for agent in agents]
    return [card for card in cards if card is not None]


@router.get("/agents/{agent_id}", response_model=AgentCard)
async def get_hub_agent(
    agent_id: str,
    session: AsyncSession = Depends(get_session),
    _user: User = Depends(get_current_user),
) -> AgentCard:
    agent = await AgentRepository(session).get_agent(agent_id)
    if agent is None or agent.status != "published" or agent.visibility != "official":
        raise ApiError("not_found", "Published agent not found", status.HTTP_404_NOT_FOUND)
    usage_counts = await agent_usage_counts(session, [agent.id])
    card = to_card(agent, usage_counts.get(agent.id, 0))
    if card is None:
        raise ApiError("not_found", "Published agent version not found", status.HTTP_404_NOT_FOUND)
    return card
