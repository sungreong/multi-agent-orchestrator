from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.database import get_session
from app.core.errors import ApiError
from app.core.security import get_current_user, get_request_id
from app.models.agent import PromptAsset
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.services.audit_service import write_audit
from app.services.rag_service import RagIndexService

router = APIRouter(prefix="/api/prompt-assets", tags=["prompt-assets"])


@router.delete("/{asset_id}")
async def delete_prompt_asset(
    asset_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> dict[str, str]:
    asset = await session.get(PromptAsset, asset_id)
    if asset is None:
        raise ApiError("not_found", "Prompt asset not found", status.HTTP_404_NOT_FOUND)
    version = await AgentRepository(session).get_version(asset.agent_version_id)
    if version is None:
        raise ApiError("not_found", "Prompt asset version not found", status.HTTP_404_NOT_FOUND)
    if user.role != "admin" and version.agent.owner_user_id != user.id:
        raise ApiError("forbidden", "You cannot delete this prompt asset", status.HTTP_403_FORBIDDEN)
    await RagIndexService(session).delete_asset_index(asset.id)
    await session.delete(asset)
    await write_audit(
        session,
        actor_user_id=user.id,
        action="prompt_asset.deleted",
        entity_type="prompt_asset",
        entity_id=asset_id,
        request_id=get_request_id(request),
    )
    await session.commit()
    return {"message": "deleted"}
