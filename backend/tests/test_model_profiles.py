from __future__ import annotations

from release_fixtures import approved_agent

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.core.errors import ApiError
from app.models.agent import Agent, AgentVersion, PromptAsset
from app.models.audit import AuditLog
from app.models.knowledge import AgentKnowledgeChunk
from app.models.model_profile import ModelProfile
from app.models.run import AgentRunAgent
from app.models.user import User
from app.schemas.agent import AgentCreate, AgentDraftUpdate
from app.schemas.model_profile import ModelProfileCreate, ModelProfileTestRequest, ModelProfileUpdate
from app.services.agent_service import AgentService
from app.services.model_profile_service import ModelProfileService
from app.services.publish_service import PublishService
from app.services.rag_service import RagIndexService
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


async def make_admin(session) -> User:
    admin = User(email="profile-admin@example.com", display_name="Profile Admin", role="admin")
    session.add(admin)
    await session.commit()
    return admin


@pytest.mark.asyncio
async def test_admin_can_create_and_activate_one_global_model_profile(session) -> None:
    admin = await make_admin(session)
    service = ModelProfileService(session)
    first = await service.create_profile(
        admin,
        ModelProfileCreate(
            name="OpenAI A",
            provider="openai",
            model_name="gpt-a",
            api_key_env_name="OPENAI_API_KEY",
            is_active=True,
        ),
        "req-a",
    )
    second = await service.create_profile(
        admin,
        ModelProfileCreate(
            name="Anthropic B",
            provider="anthropic",
            model_name="claude-b",
            api_key_env_name="ANTHROPIC_API_KEY",
        ),
        "req-b",
    )

    await service.activate_profile(admin, second.id, "req-activate")
    profiles = {profile.id: profile for profile in await service.list_profiles()}
    audit_actions = {
        log.action for log in (await session.scalars(select(AuditLog))).all()
    }

    assert profiles[first.id].is_active is False
    assert profiles[second.id].is_active is True
    assert (await service.get_active_profile()).id == second.id
    assert "model_profile.created" in audit_actions
    assert "model_profile.activated" in audit_actions


@pytest.mark.asyncio
async def test_chat_and_embedding_profiles_have_separate_defaults(session) -> None:
    admin = await make_admin(session)
    service = ModelProfileService(session)
    chat = await service.create_profile(
        admin,
        ModelProfileCreate(
            name="Chat GPT",
            model_type="chat",
            provider="openai",
            model_name="gpt-managed",
            api_key_env_name="OPENAI_API_KEY",
            is_active=True,
        ),
        "req-chat",
    )
    first_embedding = await service.create_profile(
        admin,
        ModelProfileCreate(
            name="Embedding A",
            model_type="embedding",
            provider="openai",
            model_name="text-embedding-3-small",
            api_key_env_name="OPENAI_API_KEY",
            is_active=True,
        ),
        "req-embedding-a",
    )
    second_embedding = await service.create_profile(
        admin,
        ModelProfileCreate(
            name="Embedding B",
            model_type="embedding",
            provider="fake",
            model_name="fake-embedding-b",
            is_active=True,
        ),
        "req-embedding-b",
    )

    profiles = {profile.id: profile for profile in await service.list_profiles()}
    chat_options = await service.list_selectable_profiles("chat")
    embedding_options = await service.list_selectable_profiles("embedding")

    assert profiles[chat.id].is_active is True
    assert profiles[first_embedding.id].is_active is False
    assert profiles[second_embedding.id].is_active is True
    assert (await service.get_active_profile("chat")).id == chat.id
    assert (await service.get_active_profile("embedding")).id == second_embedding.id
    assert {profile.model_type for profile in chat_options} == {"chat"}
    assert {profile.model_type for profile in embedding_options} == {"embedding"}


@pytest.mark.asyncio
async def test_rag_index_uses_active_embedding_model_profile(session) -> None:
    admin = await make_admin(session)
    embedding_profile = await ModelProfileService(session).create_profile(
        admin,
        ModelProfileCreate(
            name="Managed Embedding",
            model_type="embedding",
            provider="fake",
            model_name="fake-embedding-managed",
            is_active=True,
        ),
        "req-embedding-profile",
    )
    agent = Agent(
        owner_user_id=admin.id,
        name="Embedding RAG Agent",
        short_description="rag",
        long_description="rag",
    )
    session.add(agent)
    await session.flush()
    version = AgentVersion(agent_id=agent.id, system_prompt="Answer from knowledge.")
    session.add(version)
    await session.flush()
    asset = PromptAsset(
        agent_version_id=version.id,
        file_name="knowledge.md",
        file_type="md",
        source_type="text",
        usage_mode="rag",
        content_text="pricing policy alpha",
        checksum="embedding-profile-test",
        file_size=len("pricing policy alpha"),
        sort_order=1,
    )
    session.add(asset)
    await session.flush()

    indexer = RagIndexService(session)
    await indexer.index_asset(asset)
    chunk = await session.scalar(
        select(AgentKnowledgeChunk).where(AgentKnowledgeChunk.prompt_asset_id == asset.id)
    )

    assert chunk is not None
    assert chunk.embedding_json == indexer.embed(asset.content_text, embedding_profile)
    assert chunk.embedding_json != indexer.embed(asset.content_text)


@pytest.mark.asyncio
async def test_openai_compatible_profile_requires_safe_https_base_url(session) -> None:
    admin = await make_admin(session)
    with pytest.raises(ApiError):
        await ModelProfileService(session).create_profile(
            admin,
            ModelProfileCreate(
                name="Unsafe Local",
                provider="openai-compatible",
                model_name="local-model",
                base_url="http://127.0.0.1:11434/v1",
                api_key_env_name="OPENAI_COMPATIBLE_API_KEY",
            ),
            "req-unsafe",
        )


@pytest.mark.asyncio
async def test_admin_can_register_internal_vllm_profile_for_catalog(session) -> None:
    admin = await make_admin(session)
    profile = await ModelProfileService(session).create_profile(
        admin,
        ModelProfileCreate(
            name="사내 vLLM Llama",
            provider="vllm",
            model_name="llama-3.1-8b-instruct",
            base_url="http://vllm:8000/v1",
            temperature=0.3,
            max_output_tokens=2048,
        ),
        "req-vllm",
    )

    options = await ModelProfileService(session).list_selectable_profiles()

    assert profile.provider == "vllm"
    assert [(item.provider, item.model_name) for item in options] == [
        ("vllm", "llama-3.1-8b-instruct")
    ]


@pytest.mark.asyncio
async def test_direct_api_key_is_available_to_runtime_without_api_exposure(session) -> None:
    admin = await make_admin(session)
    service = ModelProfileService(session)
    test_key = "sk-" + "test-only"
    profile = await service.create_profile(
        admin,
        ModelProfileCreate(
            name="Direct OpenAI",
            provider="openai",
            model_name="gpt-direct",
            api_key_value=test_key,
            is_active=True,
        ),
        "req-direct-key",
    )
    version = AgentVersion(
        agent_id="agent-direct",
        model_provider="fake",
        model_name="fake-deterministic",
        temperature=0.7,
        max_output_tokens=900,
    )

    snapshot = service.snapshot(profile)
    runtime_config = service.effective_config(version, profile)

    assert profile.has_api_key is True
    assert snapshot["has_api_key"] is True
    assert "api_key_value" not in snapshot
    assert runtime_config["effective_api_key_value"] == test_key
    assert runtime_config["effective_api_key_env_name"] == ""


@pytest.mark.asyncio
async def test_provider_specific_direct_key_validation(session) -> None:
    admin = await make_admin(session)
    service = ModelProfileService(session)

    with pytest.raises(ApiError) as invalid_openai:
        await service.create_profile(
            admin,
            ModelProfileCreate(
                name="Bad OpenAI",
                provider="openai",
                model_name="gpt-bad",
                api_key_value="plain-provider-token",
            ),
            "req-bad-key",
        )

    compatible = await service.create_profile(
        admin,
        ModelProfileCreate(
            name="Compatible Direct",
            provider="openai-compatible",
            model_name="custom-model",
            base_url="https://models.example.com/v1",
            api_key_value="plain-provider-token",
        ),
        "req-compatible-key",
    )

    assert invalid_openai.value.code == "invalid_model_profile"
    assert compatible.has_api_key is True


@pytest.mark.asyncio
async def test_admin_can_test_unsaved_fake_model_profile_without_persisting(session) -> None:
    admin = await make_admin(session)
    service = ModelProfileService(session)

    result = await service.test_profile(
        admin,
        ModelProfileTestRequest(
            name="Draft Fake",
            provider="fake",
            model_name="fake-deterministic",
            input_message="연결 상태를 확인해줘.",
        ),
    )

    assert result["ok"] is True
    assert result["provider"] == "fake"
    assert result["model_name"] == "fake-deterministic"
    assert "연결 상태를 확인해줘" in result["output"]
    assert await service.list_profiles() == []


@pytest.mark.asyncio
async def test_studio_agent_model_must_be_selected_from_admin_profiles(session) -> None:
    admin = await make_admin(session)
    user = User(email="studio-user@example.com", display_name="Studio User", role="user")
    session.add(user)
    await session.commit()
    await ModelProfileService(session).create_profile(
        admin,
        ModelProfileCreate(
            name="Managed GPT",
            provider="openai",
            model_name="gpt-managed",
            api_key_env_name="OPENAI_API_KEY",
            is_active=True,
        ),
        "req-profile",
    )
    await ModelProfileService(session).create_profile(
        admin,
        ModelProfileCreate(
            name="Managed Fake",
            provider="fake",
            model_name="fake-user-choice",
        ),
        "req-fake-profile",
    )

    service = AgentService(session)
    agent = await service.create_agent(
        user,
        AgentCreate(
            name="사용자 초안",
            short_description="studio",
            long_description="studio",
            system_prompt="Answer safely.",
            model_provider="fake",
            model_name="fake-user-choice",
            temperature=0.9,
            max_output_tokens=1200,
        ),
        "req-agent",
    )
    version = agent.versions[0]

    assert version.model_provider == "fake"
    assert version.model_name == "fake-user-choice"
    assert version.temperature == 0.9
    assert version.max_output_tokens == 1200

    updated = await service.update_draft(
        user,
        agent.id,
        AgentDraftUpdate(
            model_provider="openai",
            model_name="gpt-managed",
            temperature=0.1,
            max_output_tokens=600,
        ),
        "req-update",
    )
    updated_version = updated.versions[0]

    assert updated_version.model_provider == "openai"
    assert updated_version.model_name == "gpt-managed"
    assert updated_version.temperature == 0.1
    assert updated_version.max_output_tokens == 600

    with pytest.raises(ApiError) as invalid_profile:
        await service.update_draft(
            user,
            agent.id,
            AgentDraftUpdate(
                model_provider="gemini",
                model_name="gemini-user-choice",
            ),
            "req-invalid-profile",
        )

    assert invalid_profile.value.code == "invalid_model_profile"


@pytest.mark.asyncio
async def test_agent_test_run_uses_connected_model_profile(session, monkeypatch) -> None:
    admin = await make_admin(session)
    user = User(email="test-run-user@example.com", display_name="Test Run User", role="user")
    session.add(user)
    await session.commit()
    await ModelProfileService(session).create_profile(
        admin,
        ModelProfileCreate(
            name="Connected GPT",
            provider="openai",
            model_name="gpt-connected",
            api_key_env_name="OPENAI_API_KEY",
            is_active=True,
        ),
        "req-profile",
    )
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="테스트 에이전트",
            short_description="test",
            long_description="test",
            system_prompt="Answer with the connected model.",
            model_provider="openai",
            model_name="gpt-connected",
        ),
        "req-agent",
    )

    captured = {}

    class CapturingClient:
        async def generate(self, *, system_prompt: str, user_input: str, agent_name: str) -> str:
            captured["system_prompt"] = system_prompt
            captured["user_input"] = user_input
            captured["agent_name"] = agent_name
            return "connected model answer"

    def fake_get_llm_client(runtime_agent):
        captured["runtime_agent"] = runtime_agent
        return CapturingClient()

    monkeypatch.setattr("app.services.agent_service.get_llm_client", fake_get_llm_client)

    result = await AgentService(session).run_agent_test(user, agent.id, "연동 모델로 답해줘")

    assert result["output"] == "connected model answer"
    assert not result["output"].startswith("[FakeLLM test]")
    assert result["model_config"]["model_provider"] == "openai"
    assert result["model_config"]["model_name"] == "gpt-connected"
    assert result["used_real_model"] is True
    assert captured["runtime_agent"]["effective_model_name"] == "gpt-connected"
    assert captured["user_input"] == "연동 모델로 답해줘"


@pytest.mark.asyncio
async def test_agent_test_run_targets_requested_version(session, monkeypatch) -> None:
    admin = await make_admin(session)
    user = User(email="version-test-user@example.com", display_name="Version Test User", role="user")
    session.add(user)
    await session.commit()
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="버전 테스트 에이전트",
            short_description="version test",
            long_description="version test",
            system_prompt="Published instruction.",
        ),
        "req-agent",
    )
    publish_request = await AgentService(session).create_publish_request(user, agent.id, "req-publish")
    await PublishService(session).approve(admin, publish_request.id, "ok", "req-approve")
    await AgentService(session).update_draft(
        user,
        agent.id,
        AgentDraftUpdate(system_prompt="Draft instruction."),
        "req-update",
    )

    captured = {}

    class CapturingClient:
        async def generate(self, *, system_prompt: str, user_input: str, agent_name: str) -> str:
            captured["system_prompt"] = system_prompt
            return "selected version answer"

    monkeypatch.setattr("app.services.agent_service.get_llm_client", lambda _runtime_agent: CapturingClient())

    result = await AgentService(session).run_agent_test(
        user,
        agent.id,
        "선택한 버전으로 답해줘",
        version_id=publish_request.agent_version_id,
    )

    assert result["output"] == "selected version answer"
    assert "Published instruction." in captured["system_prompt"]
    assert "Draft instruction." not in captured["system_prompt"]


@pytest.mark.asyncio
async def test_admin_official_agent_requires_registered_model_when_profiles_exist(session) -> None:
    admin = await make_admin(session)
    await ModelProfileService(session).create_profile(
        admin,
        ModelProfileCreate(
            name="Official GPT",
            provider="openai",
            model_name="gpt-official",
            api_key_env_name="OPENAI_API_KEY",
            is_active=True,
        ),
        "req-profile",
    )

    with pytest.raises(ApiError) as invalid:
        await approved_agent(session,
            admin,
            AgentCreate(
                name="미등록 모델",
                short_description="invalid",
                long_description="invalid",
                system_prompt="Answer safely.",
                model_provider="anthropic",
                model_name="claude-not-registered",
            ),
            "req-invalid",
        )

    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="등록 모델",
            short_description="valid",
            long_description="valid",
            system_prompt="Answer safely.",
            model_provider="openai",
            model_name="gpt-official",
            temperature=0.4,
        ),
        "req-valid",
    )

    version = await session.scalar(select(AgentVersion).where(AgentVersion.agent_id == agent.id))

    assert invalid.value.code == "invalid_model_profile"
    assert version.model_provider == "openai"
    assert version.model_name == "gpt-official"
    assert version.temperature == 0.4


@pytest.mark.asyncio
async def test_run_snapshot_keeps_declared_and_effective_model(session) -> None:
    admin = await make_admin(session)
    session.add(
        ModelProfile(
            name="Global GPT B",
            provider="openai",
            model_name="gpt-b",
            api_key_env_name="OPENAI_API_KEY",
            status="active",
            is_active=True,
            created_by_user_id=admin.id,
            updated_by_user_id=admin.id,
        )
    )
    agent = Agent(
        owner_user_id=admin.id,
        name="Snapshot Agent",
        short_description="",
        long_description="",
        visibility="official",
        status="published",
    )
    session.add(agent)
    await session.flush()
    version = AgentVersion(
        agent_id=agent.id,
        lifecycle_status="published",
        system_prompt="Answer.",
        model_provider="anthropic",
        model_name="claude-a",
        temperature=0.7,
        max_output_tokens=900,
    )
    session.add(version)
    await session.flush()
    agent.current_published_version_id = version.id
    await session.commit()

    run = await RunService(session).create_run(
        admin,
        None,
        "hello",
        [version.id],
        "single_agent",
        "req-run",
    )

    link = await session.scalar(select(AgentRunAgent).where(AgentRunAgent.run_id == run.id))
    assert run.id
    assert link.snapshot_json["runtime_model"]["declared_model_name"] == "claude-a"
    assert link.snapshot_json["runtime_model"]["effective_model_name"] == "gpt-b"
    assert link.snapshot_json["runtime_model"]["model_override_applied"] is True


@pytest.mark.asyncio
async def test_profile_credentials_and_default_protection(session, monkeypatch):
    service = ModelProfileService(session)
    admin = await make_admin(session)
    config = dict(name="Chat model", provider="openai", model_name="custom", base_url="https://api.openai.com/v1")
    model = await service.create_profile(admin, ModelProfileCreate(
        **config, api_key_value="sk-test-private", is_active=True), "add")
    with pytest.raises(ApiError, match="기본"):
        await service.delete_profile(admin, model.id, "delete")
    with pytest.raises(ApiError, match="기본"):
        await service.update_profile(admin, model.id, ModelProfileUpdate(model_type="embedding"), "change")
    with pytest.raises(ApiError, match="키를 다시"):
        await service.update_profile(admin, model.id, ModelProfileUpdate(base_url="https://models.example.com"), "change")

    received = []

    def client(agent):
        received.append(agent["effective_api_key_value"])
        raise ValueError("sk-test-private")

    monkeypatch.setattr("app.services.model_profile_service.get_llm_client", client)
    for fields in ({}, {"api_key_value": "", "api_key_env_name": "NEW_KEY"}, {"api_key_value": ""}):
        result = await service.test_profile(admin, ModelProfileTestRequest(**config, **fields, profile_id=model.id))
        assert not result["ok"] and "sk-test-private" not in str(result)
    assert received == ["sk-test-private", "", ""]
    result = await service.test_profile(admin, ModelProfileTestRequest(**config, model_type="embedding"))
    assert "외부 임베딩 API를 호출하지 않습니다" in result["output"]
    updated = await service.update_profile(admin, model.id, ModelProfileUpdate(api_key_env_name="NEW_KEY"), "env")
    assert not updated.has_api_key
