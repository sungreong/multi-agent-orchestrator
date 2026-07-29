from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import get_current_user
from app.models.user import User
from app.schemas.system_setting import RuntimeSettingsRead
from app.services.system_settings_service import SystemSettingsService

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("/runtime", response_model=RuntimeSettingsRead)
async def get_runtime_settings(
    session: AsyncSession = Depends(get_session),
    _user: User = Depends(get_current_user),
) -> RuntimeSettingsRead:
    return await SystemSettingsService(session).get_runtime_settings()
