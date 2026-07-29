from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import get_current_user
from app.models.user import User
from app.schemas.model_profile import ModelProfileOptionRead
from app.services.model_profile_service import ModelProfileService

router = APIRouter(prefix="/api/model-profiles", tags=["model-profiles"])


@router.get("/options", response_model=list[ModelProfileOptionRead])
async def list_model_profile_options(
    model_type: str = "chat",
    session: AsyncSession = Depends(get_session),
    _user: User = Depends(get_current_user),
) -> list:
    return await ModelProfileService(session).list_selectable_profiles(model_type=model_type)
