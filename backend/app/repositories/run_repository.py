from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.run import AgentRun, AgentRunAgent, AgentRunStep


class RunRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_run(self, run_id: str) -> AgentRun | None:
        return await self.session.get(AgentRun, run_id)

    async def list_steps(self, run_id: str) -> list[AgentRunStep]:
        stmt = select(AgentRunStep).where(AgentRunStep.run_id == run_id).order_by(AgentRunStep.created_at)
        return list((await self.session.scalars(stmt)).all())

    async def list_agents(self, run_id: str) -> list[AgentRunAgent]:
        stmt = (
            select(AgentRunAgent)
            .where(AgentRunAgent.run_id == run_id)
            .order_by(AgentRunAgent.execution_order)
        )
        return list((await self.session.scalars(stmt)).all())
