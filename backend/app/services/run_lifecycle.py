from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.run import AgentRun, AgentRunAgent, AgentRunStep
from app.services.audit_service import write_audit


async def end_unfinished_run(
    session: AsyncSession, run_id: str, user_id: str, reason: str, *, cancel: bool = False
) -> bool:
    """Only one of completion, cancellation or relay failure can claim the run."""
    status = "cancelled" if cancel else "failed"
    changed = await session.execute(
        update(AgentRun)
        .where(AgentRun.id == run_id, AgentRun.user_id == user_id, AgentRun.status.in_(("created", "running")))
        .values(status=status, completed_at=datetime.now(UTC))
    )
    if not changed.rowcount:
        await session.rollback()
        return False
    await session.execute(
        update(AgentRunAgent)
        .where(AgentRunAgent.run_id == run_id, AgentRunAgent.status.in_(("pending", "running", "created")))
        .values(status=status)
    )
    details = {"error": reason, "interrupted": True}
    session.add(AgentRunStep(
        run_id=run_id, status=status, step_type="error", error_code=reason, metadata_json=details,
    ))
    await write_audit(
        session, actor_user_id=user_id, action=f"agent_run.{status}", entity_type="agent_run",
        entity_id=run_id, request_id=run_id, metadata=details,
    )
    await session.commit()
    return True
