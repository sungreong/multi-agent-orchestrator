from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import require_admin, require_operator
from app.models.user import User
from app.schemas.observability import AdminDashboardRead, AdminRunRead, AuditLogRead
from app.services.observability_service import ObservabilityService

router = APIRouter(prefix="/api/admin", tags=["admin-observability"])


@router.get("/dashboard", response_model=AdminDashboardRead)
async def get_dashboard(
    since_days: int = Query(default=7, ge=1, le=90),
    bucket: str = Query(default="day", pattern="^(day|hour)$"),
    agent_id: str | None = None,
    status: str | None = None,
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_operator),
) -> AdminDashboardRead:
    result = await ObservabilityService(session).get_dashboard(
        since_days=since_days,
        bucket=bucket,
        agent_id=agent_id,
        status=status,
    )


    if _admin.role == "operator":
        result.recent_runs = []
        result.audit_logs = []
    return result


@router.get("/audit-logs", response_model=list[AuditLogRead])
async def list_audit_logs(
    since_days: int = Query(default=7, ge=1, le=90),
    action: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    actor_user_id: str | None = None,
    request_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
) -> list[AuditLogRead]:
    return await ObservabilityService(session).list_audit_logs(
        since_days=since_days,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        actor_user_id=actor_user_id,
        request_id=request_id,
        limit=limit,
    )


@router.get("/runs", response_model=list[AdminRunRead])
async def list_runs(
    since_days: int = Query(default=7, ge=1, le=90),
    agent_id: str | None = None,
    status: str | None = None,
    user_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
) -> list[AdminRunRead]:
    return await ObservabilityService(session).list_runs(
        since_days=since_days,
        agent_id=agent_id,
        status=status,
        user_id=user_id,
        limit=limit,
    )
