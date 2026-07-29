from __future__ import annotations

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.core.errors import ApiError
from app.models.knowledge import AgentKnowledgeChunk
from app.models.tool import Tool
from app.models.user import User
from app.schemas.agent import AgentCreate
from app.schemas.model_profile import ModelProfileCreate
from app.schemas.system_setting import RuntimeSettingsUpdate
from app.services.agent_service import AgentService
from app.services.builtin_tools import (
    MARKDOWN_GREP_TOOL_NAME,
    MARKDOWN_GREP_TOOL_TYPE,
    RAG_TOOL_NAME,
    RAG_TOOL_TYPE,
)
from app.services.markdown_context_search_service import MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA
from app.services.model_profile_service import ModelProfileService
from app.services.publish_service import PublishService
from app.services.run_service import RunService
from app.services.system_settings_service import SystemSettingsService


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
    user = User(email="settings-user@example.com", display_name="Settings User", role="user")
    admin = User(email="settings-admin@example.com", display_name="Settings Admin", role="admin")
    session.add_all([user, admin])
    await session.commit()
    await add_document_search_tools(session, admin)
    return user, admin


async def add_document_search_tools(session, admin):
    session.add_all(
        [
            Tool(
                name=RAG_TOOL_NAME,
                description="Search agent docs",
                tool_type=RAG_TOOL_TYPE,
                script_code="def run(payload):\n    return {}",
                input_schema_json={"query": "사용자 질문", "k": 4},
                created_by_user_id=admin.id,
                updated_by_user_id=admin.id,
            ),
            Tool(
                name=MARKDOWN_GREP_TOOL_NAME,
                description="Search text keyword context",
                tool_type=MARKDOWN_GREP_TOOL_TYPE,
                script_code="def run(payload):\n    return {}",
                input_schema_json=MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA,
                created_by_user_id=admin.id,
                updated_by_user_id=admin.id,
            ),
        ]
    )
    await session.commit()


@pytest.mark.asyncio
async def test_runtime_settings_drive_chat_selection_limit(session) -> None:
    _user, admin = await make_users(session)
    await SystemSettingsService(session).update_runtime_settings(
        admin,
        RuntimeSettingsUpdate(max_selected_agents=2),
        "req-settings",
    )
    agents = []
    for index in range(3):
        agent = await PublishService(session).create_official_agent(
            admin,
            AgentCreate(
                name=f"설정 한도 에이전트 {index}",
                short_description="limit",
                long_description="limit",
                system_prompt="You answer.",
            ),
            f"req-agent-{index}",
        )
        agents.append(agent)

    with pytest.raises(ApiError) as blocked:
        await RunService(session).resolve_published_version_ids([agent.id for agent in agents], [])

    assert blocked.value.code == "too_many_agents"


@pytest.mark.asyncio
async def test_runtime_settings_drive_rag_chunking(session) -> None:
    user, admin = await make_users(session)
    await SystemSettingsService(session).update_runtime_settings(
        admin,
        RuntimeSettingsUpdate(rag_chunk_chars=200, rag_chunk_overlap_chars=0, rag_top_k=2),
        "req-rag-settings",
    )
    await ModelProfileService(session).create_profile(
        admin,
        ModelProfileCreate(
            model_type="embedding",
            name="Embedding RAG Profile",
            provider="fake",
            model_name="fake-embedding",
            is_active=True,
            rag_chunk_chars=300,
            rag_chunk_overlap_chars=0,
            rag_top_k=1,
        ),
        "req-embedding-profile",
    )
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="RAG 설정 테스트",
            short_description="rag",
            long_description="rag",
            system_prompt="Use RAG.",
        ),
        "req-rag-agent",
    )

    await AgentService(session).create_text_prompt_asset(
        user,
        agent.id,
        "long.txt",
        "txt",
        "가" * 650,
        "rag",
        "req-rag-asset",
    )

    count = await session.scalar(select(func.count(AgentKnowledgeChunk.id)))
    settings = await SystemSettingsService(session).get_runtime_settings()
    assert count == 3
    assert settings.rag_top_k == 2


@pytest.mark.asyncio
async def test_runtime_settings_reject_invalid_chunk_overlap(session) -> None:
    _user, admin = await make_users(session)

    with pytest.raises(ApiError) as blocked:
        await SystemSettingsService(session).update_runtime_settings(
            admin,
            RuntimeSettingsUpdate(rag_chunk_chars=400, rag_chunk_overlap_chars=300),
            "req-invalid",
        )

    assert blocked.value.code == "invalid_system_settings"


@pytest.mark.asyncio
async def test_runtime_settings_drive_document_limits_and_parse_mode(session) -> None:
    user, admin = await make_users(session)
    await SystemSettingsService(session).update_runtime_settings(
        admin,
        RuntimeSettingsUpdate(
            max_prompt_assets_per_agent=1,
            max_rag_assets_per_agent=1,
            prompt_asset_allowed_extensions="txt",
            prompt_asset_parse_mode="compact_whitespace",
        ),
        "req-doc-policy",
    )
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="문서 정책 테스트",
            short_description="docs",
            long_description="docs",
            system_prompt="Use docs.",
        ),
        "req-doc-agent",
    )

    asset = await AgentService(session).create_text_prompt_asset(
        user,
        agent.id,
        "policy",
        "txt",
        "첫 줄   공백\n\n\n둘째 줄",
        "rag",
        "req-doc-asset",
    )

    assert asset.file_type == "txt"
    assert asset.content_text == "첫 줄 공백\n\n둘째 줄"
    with pytest.raises(ApiError) as blocked:
        await AgentService(session).create_text_prompt_asset(
            user,
            agent.id,
            "second",
            "txt",
            "두 번째 문서",
            "prompt_context",
            "req-second-doc",
        )
    assert blocked.value.code == "asset_limit_exceeded"


@pytest.mark.asyncio
async def test_runtime_settings_drive_rag_chunk_budget(session) -> None:
    user, admin = await make_users(session)
    await SystemSettingsService(session).update_runtime_settings(
        admin,
        RuntimeSettingsUpdate(
            rag_chunk_chars=200,
            rag_chunk_overlap_chars=0,
            rag_max_chunks_per_asset=1,
            rag_max_chunks_per_version=2,
        ),
        "req-chunk-budget",
    )
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="청크 정책 테스트",
            short_description="chunk",
            long_description="chunk",
            system_prompt="Use chunks.",
        ),
        "req-chunk-agent",
    )

    with pytest.raises(ApiError) as blocked:
        await AgentService(session).create_text_prompt_asset(
            user,
            agent.id,
            "oversize",
            "txt",
            "가" * 450,
            "rag",
            "req-chunk-asset",
        )

    assert blocked.value.code == "rag_chunk_limit_exceeded"
