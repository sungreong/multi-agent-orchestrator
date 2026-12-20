from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.database import get_session
from app.core.errors import ApiError
from app.core.security import get_current_user, get_request_id
from app.models.agent import DocumentRevision, PromptAsset
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import DocumentEdit, PromptAssetRead
from app.services import document_revisions as revisions
from app.services.agent_service import AgentService
from app.services.audit_service import write_audit
from app.services.rag_service import RagIndexService

Session = Annotated[AsyncSession, Depends(get_session)]
Actor = Annotated[User, Depends(get_current_user)]

router = APIRouter(prefix="/api/prompt-assets", tags=["prompt-assets"])


@router.delete("/{asset_id}")
async def delete_prompt_asset(
    asset_id: str,
    request: Request,
    session: Session,
    user: Actor,
) -> dict[str, str]:
    asset = await session.get(PromptAsset, asset_id)
    if asset is None:
        raise ApiError("not_found", "Prompt asset not found", status.HTTP_404_NOT_FOUND)
    version = await AgentRepository(session).get_version(asset.agent_version_id)
    if version is None:
        raise ApiError("not_found", "Prompt asset version not found", status.HTTP_404_NOT_FOUND)
    if user.role != "admin" and version.agent.owner_user_id != user.id:
        raise ApiError(
            "forbidden", "You cannot delete this prompt asset", status.HTTP_403_FORBIDDEN
        )
    draft = await revisions.draft_for_write(
        AgentService(session), user, version.agent_id, version.id
    )
    asset = next((item for item in draft.prompt_assets if item.id == asset_id), None)
    if not asset or asset.usage_mode == "system_prompt":
        raise ApiError(
            "prompt_in_use", "현재 시스템 지시문으로 사용 중인 문서는 삭제할 수 없습니다.", 409
        )
    expected = request.headers.get("if-match")
    if expected and expected.strip('"') != asset.checksum:
        raise ApiError("document_changed", "문서가 변경되었습니다. 새로고침 후 확인하세요.", 409)
    revisions.original_text(asset)
    revisions.record(session, draft, asset, user, "deleted")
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


@router.get("/agents/{agent_id}/history")
async def history(
    agent_id: str,
    session: Session,
    user: Actor,
):
    await AgentService(session).require_agent_access(user, agent_id)
    r = DocumentRevision
    rows = await session.execute(
        select(
            r.id,
            r.file_name,
            r.version_number,
            r.actor,
            r.action,
            r.note,
            r.document_meta,
            r.checksum,
            r.usage_mode,
            r.created_at,
        )
        .where(r.agent_id == agent_id)
        .order_by(r.id.desc())
    )
    items = [dict(row) for row in rows.mappings()]
    numbers = {}
    for item in reversed(items):
        meta = dict(item["document_meta"] or {})
        change = meta.pop("change", {})
        item["document_meta"] = meta
        item["reason"] = change.get("reason", "")
        item["parent_id"] = change.get("parent_id")
        item["restored_from"] = change.get("restored_from")
        key = revisions.document_key(item["file_name"])
        numbers[key] = numbers.get(key, 0) + 1
        item["revision_number"] = numbers[key]
    return items


@router.get("/agents/{agent_id}/content")
async def content(
    agent_id: str,
    session: Session,
    user: Actor,
    asset_id: str | None = None,
    revision_id: int | None = None,
):
    agent = await AgentService(session).require_agent_access(user, agent_id)
    if revision_id is not None:
        item = await revisions.revision_for(session, agent_id, revision_id)
    else:
        item = next((a for v in agent.versions for a in v.prompt_assets if a.id == asset_id), None)
        if not item:
            raise ApiError("not_found", "문서를 찾을 수 없습니다.", 404)
    return {
        "content": revisions.original_text(item),
        "checksum": item.checksum,
        "usage_mode": item.usage_mode,
    }


@router.post("/agents/{agent_id}/revisions", response_model=PromptAssetRead)
async def save_revision(
    agent_id: str,
    payload: DocumentEdit,
    request: Request,
    session: Session,
    user: Actor,
):
    return await revisions.revise(
        AgentService(session), user, agent_id, payload, get_request_id(request)
    )
