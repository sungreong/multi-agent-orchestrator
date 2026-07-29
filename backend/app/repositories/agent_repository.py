from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.agent import Agent, AgentVersion, PublishRequest
from app.models.tool import AgentVersionTool


class AgentRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_agent(self, agent_id: str) -> Agent | None:
        stmt = (
            select(Agent)
            .where(Agent.id == agent_id)
            .execution_options(populate_existing=True)
            .options(
                selectinload(Agent.versions).selectinload(AgentVersion.prompt_assets),
                selectinload(Agent.versions)
                .selectinload(AgentVersion.tool_links)
                .selectinload(AgentVersionTool.tool),
            )
        )
        return await self.session.scalar(stmt)

    async def list_mine(self, owner_user_id: str) -> list[Agent]:
        stmt = (
            select(Agent)
            .where(Agent.owner_user_id == owner_user_id, Agent.status != "archived")
            .order_by(Agent.updated_at.desc())
            .options(
                selectinload(Agent.versions).selectinload(AgentVersion.prompt_assets),
                selectinload(Agent.versions)
                .selectinload(AgentVersion.tool_links)
                .selectinload(AgentVersionTool.tool),
            )
        )
        return list((await self.session.scalars(stmt)).unique().all())

    async def list_all(self, *, include_archived: bool = False) -> list[Agent]:
        stmt = (
            select(Agent)
            .order_by(Agent.updated_at.desc())
            .options(
                selectinload(Agent.versions).selectinload(AgentVersion.prompt_assets),
                selectinload(Agent.versions)
                .selectinload(AgentVersion.tool_links)
                .selectinload(AgentVersionTool.tool),
            )
        )
        if not include_archived:
            stmt = stmt.where(Agent.status != "archived")
        return list((await self.session.scalars(stmt)).unique().all())

    async def list_published(self) -> list[Agent]:
        stmt = (
            select(Agent)
            .where(Agent.visibility == "official", Agent.status == "published")
            .order_by(Agent.updated_at.desc())
            .options(
                selectinload(Agent.versions),
                selectinload(Agent.versions)
                .selectinload(AgentVersion.tool_links)
                .selectinload(AgentVersionTool.tool),
            )
        )
        return list((await self.session.scalars(stmt)).unique().all())

    async def get_version(self, version_id: str) -> AgentVersion | None:
        stmt = (
            select(AgentVersion)
            .where(AgentVersion.id == version_id)
            .options(
                selectinload(AgentVersion.prompt_assets),
                selectinload(AgentVersion.agent),
                selectinload(AgentVersion.tool_links).selectinload(AgentVersionTool.tool),
            )
        )
        return await self.session.scalar(stmt)

    async def get_draft_version(self, agent_id: str) -> AgentVersion | None:
        stmt = (
            select(AgentVersion)
            .where(AgentVersion.agent_id == agent_id, AgentVersion.lifecycle_status == "draft")
            .options(
                selectinload(AgentVersion.prompt_assets),
                selectinload(AgentVersion.tool_links).selectinload(AgentVersionTool.tool),
            )
            .order_by(AgentVersion.version_number.desc())
        )
        return await self.session.scalar(stmt)

    async def list_publish_requests(self, status: str | None = None) -> list[PublishRequest]:
        stmt = select(PublishRequest).order_by(PublishRequest.created_at.desc())
        if status:
            stmt = stmt.where(PublishRequest.status == status)
        return list((await self.session.scalars(stmt)).all())
