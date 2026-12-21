from __future__ import annotations

import pytest
from sqlalchemy import delete

from app.api.routes.knowledge_health import get_knowledge_health
from app.core.errors import ApiError
from app.core.seed import ensure_tools
from app.models.knowledge import AgentKnowledgeChunk
from app.models.user import User
from app.schemas.agent import AgentCreate
from app.services.agent_service import AgentService
from app.services.prompt_file_service import PromptFileService
from app.services.rag_service import RagIndexService


async def make_agent_with_doc(session, content: str = "환불 정책은 7일 이내입니다."):
    owner = User(email="kh-owner@example.com", display_name="Owner", role="user")
    other = User(email="kh-other@example.com", display_name="Other", role="user")
    session.add_all([owner, other])
    await session.commit()
    await ensure_tools(session, owner)
    agent = await AgentService(session).create_agent(
        owner,
        AgentCreate(name="KH", short_description="s", long_description="l", system_prompt="p"),
        "req-kh-agent",
    )
    asset = await AgentService(session).create_text_prompt_asset(
        owner, agent.id, "doc", "md", content, "rag", "req-kh-asset"
    )
    return owner, other, agent, asset


async def health(session, user, agent):
    return await get_knowledge_health(agent.id, None, session, user)


@pytest.mark.asyncio
async def test_fresh_after_indexing(session) -> None:
    owner, _other, agent, _asset = await make_agent_with_doc(session)
    result = await health(session, owner, agent)
    assert result.healthy is True
    assert result.assets[0].status == "fresh"
    assert result.reindexable is True


@pytest.mark.asyncio
async def test_missing_when_chunks_deleted(session) -> None:
    owner, _other, agent, asset = await make_agent_with_doc(session)
    await session.execute(delete(AgentKnowledgeChunk).where(AgentKnowledgeChunk.prompt_asset_id == asset.id))
    await session.commit()
    result = await health(session, owner, agent)
    assert result.assets[0].status == "missing"
    assert result.healthy is False


@pytest.mark.asyncio
async def test_stale_when_source_changes_and_reindex_fixes(session) -> None:
    owner, _other, agent, asset = await make_agent_with_doc(session)
    PromptFileService()._resolve(asset.content_path).write_text("완전히 다른 새 내용입니다.", encoding="utf-8")
    result = await health(session, owner, agent)
    assert result.assets[0].status == "stale"
    assert "source_changed" in result.assets[0].reasons
    await AgentService(session).rebuild_rag_index(owner, agent.id, "req-kh-reindex")
    assert (await health(session, owner, agent)).healthy is True


@pytest.mark.asyncio
async def test_outdated_when_chunk_config_changes(session) -> None:
    long_text = "문장입니다. " * 200
    owner, _other, agent, _asset = await make_agent_with_doc(session, long_text)
    original = RagIndexService.split_text

    def smaller(self, content, *, chunk_chars, chunk_overlap_chars, parse_mode="plain_text"):
        return original(self, content, chunk_chars=300, chunk_overlap_chars=chunk_overlap_chars, parse_mode=parse_mode)

    RagIndexService.split_text = smaller
    try:
        result = await health(session, owner, agent)
    finally:
        RagIndexService.split_text = original
    assert result.assets[0].status == "outdated"
    assert "chunking_config_changed" in result.assets[0].reasons


@pytest.mark.asyncio
async def test_orphaned_chunks_for_non_rag_asset(session) -> None:
    owner, _other, agent, asset = await make_agent_with_doc(session)
    asset.usage_mode = "prompt_context"
    await session.commit()
    result = await health(session, owner, agent)
    assert result.assets[0].status == "orphaned"


@pytest.mark.asyncio
async def test_other_user_forbidden(session) -> None:
    _owner, other, agent, _asset = await make_agent_with_doc(session)
    with pytest.raises(ApiError) as exc:
        await health(session, other, agent)
    assert exc.value.status_code == 403
