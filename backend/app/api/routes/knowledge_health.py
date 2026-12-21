from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.security import get_current_user
from app.models.user import User
from app.services.agent_service import AgentService
from app.services.rag_service import RagIndexService

session_dependency = Depends(get_session)
user_dependency = Depends(get_current_user)
router = APIRouter(prefix="/api/agents", tags=["knowledge-health"])


class KnowledgeAssetHealth(BaseModel):
    prompt_asset_id: str
    file_name: str
    usage_mode: str
    status: str
    reasons: list[str]
    stored_chunks: int
    expected_chunks: int
    source_missing: bool


class KnowledgeHealthResponse(BaseModel):
    agent_id: str
    version_id: str
    reindex_target_version_id: str
    reindexable: bool
    healthy: bool
    counts: dict[str, int]
    assets: list[KnowledgeAssetHealth]


@router.get("/{agent_id}/rag/health", response_model=KnowledgeHealthResponse)
async def get_knowledge_health(
    agent_id: str,
    version_id: str | None = Query(default=None),
    session: AsyncSession = session_dependency,
    user: User = user_dependency,
) -> KnowledgeHealthResponse:
    service = AgentService(session)
    agent = await service.require_agent_access(user, agent_id)
    version = await service._resolve_version_for_rag_search(agent, version_id)
    # 기존 POST /rag/reindex 는 항상 기본 대상 버전(draft 우선)을 재생성한다.
    target = await service._resolve_version_for_rag_search(agent, None)
    items = await RagIndexService(session).inspect_version(version.id)
    counts: dict[str, int] = {}
    for item in items:
        counts[item.status] = counts.get(item.status, 0) + 1
    return KnowledgeHealthResponse(
        agent_id=agent.id,
        version_id=version.id,
        reindex_target_version_id=target.id,
        reindexable=version.id == target.id,
        healthy=all(item.status == "fresh" for item in items),
        counts=counts,
        assets=[KnowledgeAssetHealth(**item.__dict__) for item in items],
    )
