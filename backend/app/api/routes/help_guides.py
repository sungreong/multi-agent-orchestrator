from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import get_current_user, get_request_id, require_admin
from app.models.user import User
from app.schemas.help_guide import HelpGuideRead, HelpGuideUpdate
from app.services.help_guide_service import HelpGuideService

router = APIRouter(tags=["help-guides"])


@router.get("/api/help-guides", response_model=list[HelpGuideRead])
async def list_help_guides(
    session: AsyncSession = Depends(get_session),
    _user: User = Depends(get_current_user),
) -> list:
    return await HelpGuideService(session).list_guides(active_only=True)


@router.get("/api/admin/help-guides", response_model=list[HelpGuideRead])
async def list_admin_help_guides(
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
) -> list:
    return await HelpGuideService(session).list_guides()


@router.patch("/api/admin/help-guides/{guide_key}", response_model=HelpGuideRead)
async def update_admin_help_guide(
    guide_key: str,
    payload: HelpGuideUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await HelpGuideService(session).update_guide(admin, guide_key, payload, get_request_id(request))
