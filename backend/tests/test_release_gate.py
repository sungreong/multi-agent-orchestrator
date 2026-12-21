import pytest
from sqlalchemy import select
from test_chat_sessions import make_users

from app.api.routes.agents import release_content
from app.api.routes.hub import list_hub_agents
from app.core.errors import ApiError
from app.models.agent import PublishRequest
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCreate, AgentDraftUpdate
from app.services.agent_service import AgentService
from app.services.publish_service import PublishService
from app.services.run_service import RunService


@pytest.mark.asyncio
async def test_creator_cannot_release_or_review_and_stale_release_cannot_return(session):
    user, author = await make_users(session)
    service = PublishService(session)
    agent = await service.create_official_agent(author, AgentCreate(
        name="정책", short_description="정책 조회", long_description="정책 조회", system_prompt="Use policy",
    ), "new")
    request = await session.scalar(select(PublishRequest).where(PublishRequest.agent_id == agent.id))
    assert request.status == "pending"
    assert not await AgentRepository(session).list_published()
    for method, actor in ((service.approve, user), (service.approve, author), (service.reject, author)):
        with pytest.raises(ApiError):
            await method(actor, request.id, "no", "blocked")
    reviewer = User(email="another@test.local", display_name="검토자", role="admin", status="inactive")
    session.add(reviewer)
    await session.commit()
    with pytest.raises(ApiError):
        await service.approve(reviewer, request.id, "", "inactive")
    reviewer.status = "active"
    await session.commit()
    await service.approve(reviewer, request.id, "ok", "approve")
    assert request.reviewed_by == reviewer.id and request.status == "approved"
    with pytest.raises(ApiError):
        await service.reject(reviewer, request.id, "", "duplicate")
    drafts = AgentService(session)
    update = await drafts.create_publish_request(author, agent.id, "update")
    await service.disable_agent(reviewer, agent.id, "disable")
    with pytest.raises(ApiError) as stale:
        await service.approve(reviewer, update.id, "ok", "stale")
    assert stale.value.code == "stale_release"
    assert not await AgentRepository(session).list_published()


@pytest.mark.asyncio
async def test_pending_changes_do_not_leak_to_other_users(session):
    owner, admin = await make_users(session)
    drafts = AgentService(session)
    service = PublishService(session)
    agent = await drafts.create_agent(owner, AgentCreate(
        name="운영 이름", short_description="old", long_description="old", system_prompt="Original policy",
    ), "new")
    first = await drafts.create_publish_request(owner, agent.id, "first")
    await service.approve(admin, first.id, "", "approve")
    old = first.agent_version_id
    await drafts.update_draft(owner, agent.id, AgentDraftUpdate(name="새 이름", short_description="new"), "edit")
    with pytest.raises(ApiError) as changed:
        await drafts.create_publish_request(owner, agent.id, "changed", expected_draft_id="wrong", expected_published_id=old)
    assert changed.value.code == "stale_release"
    update = await drafts.create_publish_request(owner, agent.id, "submit", "이름 변경")
    await drafts.update_draft(owner, agent.id, AgentDraftUpdate(name="다음 초안"), "later")
    hub = await list_hub_agents(session, admin)
    assert (hub[0].name, hub[0].short_description, hub[0].version_id) == ("운영 이름", "old", old)
    await service.approve(admin, update.id, "", "second")
    hub = await list_hub_agents(session, admin)
    assert (hub[0].name, hub[0].short_description) == ("새 이름", "new")
    content = await release_content(agent.id, update.agent_version_id, session, owner)
    assert content["system_prompt"] == "Original policy"
    with pytest.raises(ApiError) as stale:
        await RunService(session).resolve_published_version_ids([], [old], user=admin, purpose="chat")
    assert stale.value.code == "release_changed"
