from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import get_current_user
from app.models.user import User
from app.schemas.tool import ToolSummary
from app.services.tool_service import ToolService

router = APIRouter(prefix="/api/tools", tags=["tools"])


@router.get("", response_model=list[ToolSummary])
async def list_active_tools(
    session: AsyncSession = Depends(get_session),
    _user: User = Depends(get_current_user),
):
    return await ToolService(session).list_tools(active_only=True)
