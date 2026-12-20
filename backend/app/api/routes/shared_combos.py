from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.database import get_session
from app.core.security import get_current_user
from app.models.user import User
from app.schemas.shared_combo import SharedComboCreate, SharedComboRead, SharedComboShare
from app.services.shared_combo_service import SharedComboService

session_dependency = Depends(get_session)
user_dependency = Depends(get_current_user)
router = APIRouter(prefix="/api/shared-combos", tags=["shared-combos"])


@router.get("", response_model=list[SharedComboRead])
async def list_shared_combos(
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> list[SharedComboRead]:
    return await SharedComboService(session).list_for_user(user)


@router.post("", response_model=SharedComboRead, status_code=status.HTTP_201_CREATED)
async def create_shared_combo(
    payload: SharedComboCreate,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> SharedComboRead:
    return await SharedComboService(session).create(user, payload)


@router.put("/{combo_id}/share", response_model=SharedComboRead)
async def update_shared_combo_share(
    combo_id: str,
    payload: SharedComboShare,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> SharedComboRead:
    return await SharedComboService(session).update_share(user, combo_id, payload)


@router.delete("/{combo_id}")
async def delete_shared_combo(
    combo_id: str,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> dict[str, bool]:
    await SharedComboService(session).delete(user, combo_id)
    return {"ok": True}


@router.delete("/{combo_id}/membership")
async def leave_shared_combo(
    combo_id: str,
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> dict[str, bool]:
    await SharedComboService(session).leave(user, combo_id)
    return {"ok": True}
