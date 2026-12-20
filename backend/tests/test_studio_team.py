from release_fixtures import approved_agent
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select
from test_chat_sessions import AgentCreate, make_users

from app.api.routes.hub import agent_usage_counts
from app.api.routes.runs import RuntimeClient, stream_studio_run, stream_unified_chat_run
from app.core.errors import ApiError
from app.models.chat import ChatSession
from app.models.run import AgentRun, AgentRunAgent
from app.repositories.agent_repository import AgentRepository
from app.schemas.chat import UnifiedRunStreamRequest
from app.services.run_scheduler import build_internal_request


@pytest.mark.asyncio
async def test_studio_draft_and_release_are_isolated(session):
    user, owner = await make_users(session)
    agent = await approved_agent(session, owner, AgentCreate(
        name="분리 검증", short_description="a", long_description="b", system_prompt="Test",
    ), "official")
    agent = await AgentRepository(session).get_agent(agent.id)
    draft = next(v for v in agent.versions if v.lifecycle_status == "draft")
    release = agent.current_published_version_id
    req = build_internal_request("test")
    payload = UnifiedRunStreamRequest(input_message="질문", selected_agent_version_ids=[draft.id])
    with pytest.raises(ApiError) as blocked:
        await stream_unified_chat_run(payload, req, session, owner)
    assert blocked.value.code == "draft_in_chat"
    with pytest.raises(ApiError) as denied:
        await stream_studio_run(payload, req, session, user)
    assert denied.value.code == "unpublished_agent"
    with pytest.raises(ApiError) as mixed:
        await stream_studio_run(payload.model_copy(update={"session_id": "chat"}), req, session, owner)
    assert mixed.value.code == "test_session"
    seen = []

    async def stream(self, runtime):
        seen.append(runtime)
        yield b'event: run.completed\ndata: {}\n\n'

    async def consume(response):
        return [chunk async for chunk in response.body_iterator]

    with patch.object(RuntimeClient, "stream_run", stream), patch(
        "app.api.routes.runs.memory_for", AsyncMock(return_value="private note")
    ) as memory:
        comparison = payload.model_copy(update={
            "execution_mode": "compare_mode", "selected_agent_version_ids": [draft.id, release],
        })
        await consume(await stream_studio_run(comparison, req, session, owner))
        assert seen[0].runtime_settings["agent_assignments"] == [
            {"version_id": key, "task": ""} for key in [draft.id, release]
        ]
        assert "초안 v" in seen[0].selected_agent_versions[0].name
        assert "배포 v" in seen[0].selected_agent_versions[1].name
        assert seen[0].selected_agent_versions[0].version_id == draft.id
        assert not seen[0].conversation_history
        memory.assert_not_awaited()
        assert await session.scalar(select(ChatSession)) is None
        assert (await session.scalar(select(AgentRun))).session_id is None
        assert (await session.scalar(select(AgentRunAgent))).snapshot_json["purpose"] == "studio_test"
        assert not await agent_usage_counts(session, [agent.id])
        payload.selected_agent_version_ids = [release]
        await consume(await stream_unified_chat_run(payload, req, session, user))
        assert seen[1].selected_agent_versions[0].version_id == release
        memory.assert_awaited_once()
        assert await session.scalar(select(ChatSession)) is not None
        assert await agent_usage_counts(session, [agent.id]) == {agent.id: 1}
