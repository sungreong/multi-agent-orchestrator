from __future__ import annotations

import pytest
from release_fixtures import approve_pending, approved_agent
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.requests import Request

from app.api.routes.admin import disable_agent as disable_admin_agent_route
from app.api.routes.admin import reactivate_agent as reactivate_admin_agent_route
from app.core.database import Base
from app.models.agent import AgentVersion, PublishRequest
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCreate, AgentDraftUpdate, AgentRead
from app.services.agent_service import AgentService
from app.services.publish_service import PublishService
from app.services.run_service import RunService


@pytest.fixture()
async def session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as db:
        yield db
    await engine.dispose()


async def make_users(session):
    user = User(email="publish-user@example.com", display_name="Publish User", role="user")
    admin = User(email="publish-admin@example.com", display_name="Publish Admin", role="admin")
    session.add_all([user, admin])
    await session.commit()
    return user, admin


@pytest.mark.asyncio
async def test_disabling_user_published_agent_keeps_author_draft_usable(session) -> None:
    user, admin = await make_users(session)
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="로컬 유지 테스트",
            short_description="draft survives hub disable",
            long_description="draft survives hub disable",
            system_prompt="You answer from the local draft.",
        ),
        "req-create",
    )
    draft_version_id = agent.versions[0].id
    publish_request = await AgentService(session).create_publish_request(user, agent.id, "req-publish")
    await PublishService(session).approve(admin, publish_request.id, "ok", "req-approve")
    published_version_id = publish_request.agent_version_id

    await PublishService(session).disable_agent(admin, agent.id, "req-disable")

    reloaded = await AgentRepository(session).get_agent(agent.id)
    mine = await AgentRepository(session).list_mine(user.id)
    draft_version = next(version for version in reloaded.versions if version.id == draft_version_id)
    disabled_version = next(version for version in reloaded.versions if version.id == published_version_id)

    assert any(item.id == reloaded.id for item in mine)
    assert reloaded.status == "draft"
    assert reloaded.visibility == "private"
    assert reloaded.current_published_version_id is None
    assert draft_version.lifecycle_status == "draft"
    assert disabled_version.lifecycle_status == "disabled"
    assert await AgentRepository(session).list_published() == []

    result = await AgentService(session).run_agent_test(user, agent.id, "초안 테스트")
    assert result["output"]
    with pytest.raises(Exception, match="Only published"):
        await RunService(session).resolve_published_version_ids([agent.id], [])
    with pytest.raises(Exception, match="Only published"):
        await RunService(session).resolve_published_version_ids([], [published_version_id])


@pytest.mark.asyncio
async def test_publish_request_requires_representative_example_question(session) -> None:
    user, _admin = await make_users(session)
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="대표 질문 필수 테스트",
            short_description="examples",
            long_description="examples",
            system_prompt="You answer with examples.",
        ),
        "req-create",
    )
    draft = await AgentRepository(session).get_draft_version(agent.id)
    draft.runtime_config_json = {}
    await session.commit()

    with pytest.raises(Exception, match="대표 예시 질문"):
        await AgentService(session).create_publish_request(user, agent.id, "req-publish")


@pytest.mark.asyncio
async def test_repeated_publish_tracks_release_history_on_same_agent(session) -> None:
    user, admin = await make_users(session)
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="반복 배포 에이전트",
            short_description="release history",
            long_description="release history",
            system_prompt="You answer release v1.",
        ),
        "req-create",
    )

    first_request = await AgentService(session).create_publish_request(
        user,
        agent.id,
        "req-publish-v1",
        "초기 운영 배포",
    )
    await PublishService(session).approve(admin, first_request.id, "v1 ok", "req-approve-v1")
    first_version_id = first_request.agent_version_id

    await AgentService(session).update_draft(
        user,
        agent.id,
        AgentDraftUpdate(
            name="반복 배포 에이전트 v2",
            short_description="release history updated",
            system_prompt="You answer release v2 with updated policy.",
        ),
        "req-update-draft",
    )
    second_request = await AgentService(session).create_publish_request(
        user,
        agent.id,
        "req-publish-v2",
        "정책 답변 업데이트",
    )
    await PublishService(session).approve(admin, second_request.id, "v2 ok", "req-approve-v2")

    reloaded = await AgentRepository(session).get_agent(agent.id)
    first_version = await AgentRepository(session).get_version(first_version_id)
    second_version = await AgentRepository(session).get_version(second_request.agent_version_id)

    assert reloaded.id == agent.id
    assert reloaded.current_published_version_id == second_version.id
    assert first_version.lifecycle_status == "published"
    assert second_version.lifecycle_status == "published"
    assert second_version.version_number > first_version.version_number
    assert any(version.lifecycle_status == "draft_snapshot" for version in reloaded.versions)
    assert second_version.runtime_config_json["release_note"] == "정책 답변 업데이트"
    assert second_version.runtime_config_json["previous_published_version_id"] == first_version_id
    assert second_version.runtime_config_json["publish_request_id"] == second_request.id
    assert second_version.runtime_config_json["release_status"] == "published"
    assert second_version.runtime_config_json["published_by_user_id"] == admin.id
    assert second_version.runtime_config_json["published_at"]
    assert first_version.runtime_config_json["agent_identity"]["name"] == "반복 배포 에이전트"
    assert second_version.runtime_config_json["agent_identity"]["name"] == "반복 배포 에이전트 v2"
    assert second_version.runtime_config_json["agent_identity"]["short_description"] == "release history updated"


@pytest.mark.asyncio
async def test_official_agent_creation_also_creates_management_draft(session) -> None:
    _user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="공식 초안 동기화 테스트",
            short_description="official draft",
            long_description="official draft",
            system_prompt="You answer as the official version.",
            example_questions=["운영 기준을 알려줘."],
        ),
        "req-create-official",
    )

    reloaded = await AgentRepository(session).get_agent(agent.id)
    published = next(version for version in reloaded.versions if version.lifecycle_status == "published")
    draft = next(version for version in reloaded.versions if version.lifecycle_status == "draft")

    assert reloaded.status == "published"
    assert reloaded.visibility == "official"
    assert reloaded.current_published_version_id == published.id
    assert draft.version_number == published.version_number + 1
    assert draft.system_prompt == published.system_prompt
    assert draft.model_provider == published.model_provider
    assert draft.model_name == published.model_name
    assert draft.example_questions == ["운영 기준을 알려줘."]


@pytest.mark.asyncio
async def test_disabled_official_agent_is_removed_from_chat_resolution(session) -> None:
    _user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="비활성화 테스트",
            short_description="disable",
            long_description="disable",
            system_prompt="You answer.",
        ),
        "req-create",
    )
    version_id = agent.current_published_version_id
    assert version_id is not None

    await PublishService(session).disable_agent(admin, agent.id, "req-disable")

    disabled_version = await AgentRepository(session).get_version(version_id)
    disabled_agent = await AgentRepository(session).get_agent(agent.id)
    draft_version = next(version for version in disabled_agent.versions if version.lifecycle_status == "draft")

    assert disabled_agent.status == "draft"
    assert disabled_agent.visibility == "private"
    assert disabled_agent.current_published_version_id is None
    assert draft_version.system_prompt == "You answer."
    assert disabled_version.lifecycle_status == "disabled"
    assert await AgentRepository(session).list_published() == []
    with pytest.raises(Exception, match="Only published"):
        await RunService(session).resolve_published_version_ids([agent.id], [])
    with pytest.raises(Exception, match="Only published"):
        await RunService(session).resolve_published_version_ids([], [version_id])


@pytest.mark.asyncio
async def test_disabled_official_agent_can_be_reactivated_for_hub(session) -> None:
    _user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="재개 테스트",
            short_description="resume",
            long_description="resume",
            system_prompt="You answer.",
        ),
        "req-create",
    )
    version_id = agent.current_published_version_id
    assert version_id is not None

    await PublishService(session).disable_agent(admin, agent.id, "req-disable")
    reactivated = await PublishService(session).reactivate_agent(admin, agent.id, "req-reactivate")
    assert reactivated.current_published_version_id is None
    assert not await AgentRepository(session).list_published()
    await approve_pending(session, reactivated)
    version = await AgentRepository(session).get_version(version_id)

    assert reactivated.status == "published"
    assert reactivated.visibility == "official"
    assert reactivated.current_published_version_id != version_id
    assert version.lifecycle_status == "disabled"
    version_id = reactivated.current_published_version_id
    assert [item.id for item in await AgentRepository(session).list_published()] == [agent.id]
    assert await RunService(session).resolve_published_version_ids([agent.id], []) == [version_id]


@pytest.mark.asyncio
async def test_disable_official_agent_route_returns_serializable_agent(session) -> None:
    _user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="비활성화 응답 테스트",
            short_description="disable response",
            long_description="disable response",
            system_prompt="You answer.",
        ),
        "req-create",
    )
    version_id = agent.current_published_version_id
    request = Request({"type": "http", "method": "POST", "path": "/api/admin/agents/disable", "headers": []})
    request.state.request_id = "req-disable-route"

    disabled = await disable_admin_agent_route(agent.id, request, session, admin)
    read_model = AgentRead.model_validate(disabled)
    published_read = next(version for version in read_model.versions if version.id == version_id)

    assert read_model.status == "draft"
    assert read_model.visibility == "private"
    assert read_model.current_published_version_id is None
    assert published_read.lifecycle_status == "disabled"
    assert any(version.lifecycle_status == "draft" for version in read_model.versions)


@pytest.mark.asyncio
async def test_reactivate_official_agent_route_returns_serializable_agent(session) -> None:
    _user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="재활성화 응답 테스트",
            short_description="reactivate response",
            long_description="reactivate response",
            system_prompt="You answer.",
        ),
        "req-create",
    )
    await PublishService(session).disable_agent(admin, agent.id, "req-disable")
    request = Request({"type": "http", "method": "POST", "path": "/api/admin/agents/reactivate", "headers": []})
    request.state.request_id = "req-reactivate-route"

    reactivated = await reactivate_admin_agent_route(agent.id, request, session, admin)
    read_model = AgentRead.model_validate(reactivated)

    assert read_model.current_published_version_id is None
    assert any(v.lifecycle_status == "pending_review" for v in read_model.versions)


@pytest.mark.asyncio
async def test_author_can_cancel_pending_publish_request_and_remove_review_version(session) -> None:
    user, _admin = await make_users(session)
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="취소 가능한 에이전트",
            short_description="cancel publish",
            long_description="cancel publish",
            system_prompt="You answer from a draft.",
        ),
        "req-create",
    )
    publish_request = await AgentService(session).create_publish_request(user, agent.id, "req-publish")
    review_version_id = publish_request.agent_version_id

    await AgentService(session).cancel_pending_publish_request(user, agent.id, "req-cancel")

    reloaded = await AgentRepository(session).get_agent(agent.id)
    requests = list((await session.scalars(select(PublishRequest))).all())
    review_version = await session.get(AgentVersion, review_version_id)

    assert requests == []
    assert review_version is None
    assert [version.lifecycle_status for version in reloaded.versions] == ["draft"]
    assert any(item.id == agent.id for item in await AgentRepository(session).list_mine(user.id))

    next_request = await AgentService(session).create_publish_request(user, agent.id, "req-publish-again")
    assert next_request.agent_version_id != review_version_id


@pytest.mark.asyncio
async def test_batch_approval_personal_history_and_model_pin(session):
    from app.api.routes.agents import my_publish_requests
    from app.core.errors import ApiError
    from app.schemas.model_profile import ModelProfileCreate, ModelProfileUpdate
    from app.services import release_models
    from app.services.model_profile_service import ModelProfileService

    user, admin = await make_users(session)
    service = AgentService(session)
    requests = []
    for name in ("Finance", "Operations"):
        agent = await service.create_agent(user, AgentCreate(
            name=name, short_description="batch release", long_description="batch release",
            system_prompt="Answer user questions accurately.",
        ), "create")
        requests.append(await service.create_publish_request(user, agent.id, "submit"))
    ids = [r.id for r in requests]
    versions = [r.agent_version_id for r in requests]
    publisher = PublishService(session)
    with pytest.raises(ApiError):
        await publisher.approve_many(admin, [ids[0], "zzz-missing"], "review", "batch")
    await session.refresh(user)
    await session.refresh(admin)
    assert [r.status for r in await my_publish_requests(session, user)] == ["pending", "pending"]
    await publisher.approve_many(admin, ids, "checked", "batch")
    assert not await my_publish_requests(session, admin)
    assert [(r.status, r.review_comment) for r in await my_publish_requests(session, user)] == [
        ("approved", "checked"), ("approved", "checked")
    ]
    profiles = ModelProfileService(session)
    for name in ("old", "new"):
        await profiles.create_profile(admin, ModelProfileCreate(
            name=name, provider="openai", model_name=name, api_key_env_name="OPENAI_API_KEY", is_active=True
        ), "profile")
    old = next(p for p in await profiles.list_profiles() if p.model_name == "old")
    key, other = versions
    change = release_models.Change(versions={key: None}, profile_id=old.id, provider="openai", model_name="old")
    await release_models.change(session, admin, change, "pin")
    result = await release_models.resolve(session, versions)
    assert result[key] == (old, True)
    from app.api.routes.runs import build_runtime_payload

    run = await RunService(session).create_run(user, None, "hello", [key], "single_agent", "pin-run")
    runtime = await build_runtime_payload(session, run, [key])
    assert runtime.selected_agent_versions[0].effective_model_name == "old"
    assert result[other][0].model_name == "new"
    with pytest.raises(ApiError):
        await release_models.change(session, admin, change, "stale")
    for update in (ModelProfileUpdate(status="inactive"), ModelProfileUpdate(model_name="replacement")):
        with pytest.raises(ApiError, match="고정"):
            await profiles.update_profile(admin, old.id, update, "blocked")
    with pytest.raises(ApiError, match="고정"):
        await profiles.delete_profile(admin, old.id, "blocked")
    old.status = "inactive"
    await session.commit()
    with pytest.raises(ApiError):
        await release_models.resolve(session, versions)
    revision = (await release_models.current_pins(session))[key]["revision"]
    reset = release_models.Change(versions={key: revision}, profile_id=None)
    await release_models.change(session, admin, reset, "reset")
    assert (await release_models.resolve(session, versions))[key][0].model_name == "new"
