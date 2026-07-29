from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.models.knowledge import AgentKnowledgeChunk
from app.models.tool import Tool
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCloneRequest, AgentCreate, AgentDraftFromVersionRequest
from app.services.agent_clone_service import AgentCloneService
from app.services.agent_service import AgentService
from app.services.builtin_tools import (
    MARKDOWN_GREP_TOOL_NAME,
    MARKDOWN_GREP_TOOL_TYPE,
    RAG_TOOL_NAME,
    RAG_TOOL_TYPE,
)
from app.services.markdown_context_search_service import MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA
from app.services.prompt_file_service import PromptFileService


@pytest.fixture()
async def session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as db:
        yield db
    await engine.dispose()


async def make_user(session) -> User:
    user = User(email="clone-user@example.com", display_name="Clone User", role="user")
    admin = User(email="clone-admin@example.com", display_name="Clone Admin", role="admin")
    session.add_all([user, admin])
    await session.flush()
    session.add_all(
        [
            Tool(
                name="계산 에이전트",
                description="숫자 계산을 검산합니다.",
                tool_type="python",
                script_code="def run(payload):\n    return {'ok': True}",
                input_schema_json={},
                created_by_user_id=admin.id,
                updated_by_user_id=admin.id,
            ),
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
                description="Search Markdown keyword context",
                tool_type=MARKDOWN_GREP_TOOL_TYPE,
                script_code="def run(payload):\n    return {}",
                input_schema_json=MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA,
                created_by_user_id=admin.id,
                updated_by_user_id=admin.id,
            ),
        ]
    )
    await session.commit()
    return user


async def create_source_agent(session, user: User):
    normal_tool = await session.scalar(select(Tool).where(Tool.tool_type == "python"))
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="정책 질의응답 에이전트",
            short_description="업무 지식을 바탕으로 답변합니다.",
            long_description="업무 지식을 바탕으로 답변합니다.",
            system_prompt="고객 문의에 대해 문서 근거와 함께 한국어로 답변합니다.",
            tool_ids=[normal_tool.id],
            example_questions=["환불 정책을 알려줘."],
        ),
        "req-create-source",
    )
    await AgentService(session).upload_prompt_asset(
        user,
        agent.id,
        "업무 지식.md",
        "# 환불 정책\n구매 후 7일 이내에는 환불 요청이 가능합니다.",
        "req-upload-source",
        usage_mode="rag",
    )
    return await AgentRepository(session).get_agent(agent.id)


@pytest.mark.asyncio
async def test_clone_agent_can_copy_documents_and_indexes(session) -> None:
    user = await make_user(session)
    source = await create_source_agent(session, user)
    source_version = source.versions[0]

    cloned = await AgentCloneService(session).clone_agent(
        user,
        source.id,
        AgentCloneRequest(
            name="정책 질의응답 에이전트 복제",
            source_version_id=source_version.id,
            include_documents=True,
        ),
        "req-clone-docs",
    )
    cloned_version = cloned.versions[0]

    assert cloned.id != source.id
    assert cloned.owner_user_id == user.id
    assert cloned.status == "draft"
    assert cloned.visibility == "private"
    assert cloned_version.system_prompt == source_version.system_prompt
    assert cloned_version.prompt_assets[0].file_name == "업무 지식.md"
    assert cloned_version.prompt_assets[0].content_path != source_version.prompt_assets[0].content_path
    assert PromptFileService().read_prompt_asset(cloned_version.prompt_assets[0]).startswith("# 환불 정책")
    tool_types = {tool.tool_type for tool in cloned_version.tools}
    assert {"python", RAG_TOOL_TYPE, MARKDOWN_GREP_TOOL_TYPE}.issubset(tool_types)
    chunk_count = await session.scalar(
        select(AgentKnowledgeChunk).where(AgentKnowledgeChunk.agent_version_id == cloned_version.id)
    )
    assert chunk_count is not None


@pytest.mark.asyncio
async def test_clone_agent_can_reset_documents_and_skip_document_tools(session) -> None:
    user = await make_user(session)
    source = await create_source_agent(session, user)

    cloned = await AgentCloneService(session).clone_agent(
        user,
        source.id,
        AgentCloneRequest(name="문서 없는 복제", include_documents=False),
        "req-clone-empty",
    )
    cloned_version = cloned.versions[0]

    assert cloned_version.prompt_assets == []
    assert "system_prompt_asset_id" not in cloned_version.runtime_config_json
    tool_types = {tool.tool_type for tool in cloned_version.tools}
    assert "python" in tool_types
    assert RAG_TOOL_TYPE not in tool_types
    assert MARKDOWN_GREP_TOOL_TYPE not in tool_types
    chunk_count = await session.scalar(
        select(AgentKnowledgeChunk).where(AgentKnowledgeChunk.agent_version_id == cloned_version.id)
    )
    assert chunk_count is None


@pytest.mark.asyncio
async def test_create_draft_from_published_version_preserves_full_prompt(session) -> None:
    user = await make_user(session)
    source = await create_source_agent(session, user)
    source_version = source.versions[0]
    full_prompt = "긴 운영 지시문입니다.\n" + ("절차 확인\n" * 180) + "PROMPT_TAIL"
    prompt_ref_id, prompt_path, prompt_preview = PromptFileService().write_text(
        "system_prompts",
        full_prompt,
    )
    source.status = "published"
    source.visibility = "official"
    source.current_published_version_id = source_version.id
    source_version.lifecycle_status = "published"
    source_version.system_prompt = prompt_preview
    source_version.system_prompt_ref_id = prompt_ref_id
    source_version.system_prompt_path = prompt_path
    await session.commit()

    updated = await AgentCloneService(session).create_draft_from_version(
        user,
        source.id,
        AgentDraftFromVersionRequest(source_version_id=source_version.id),
        "req-management-draft",
    )
    draft_version = next(version for version in updated.versions if version.lifecycle_status == "draft")
    published_version = next(version for version in updated.versions if version.lifecycle_status == "published")

    assert updated.id == source.id
    assert updated.current_published_version_id == published_version.id
    assert draft_version.version_number == published_version.version_number + 1
    assert draft_version.system_prompt == full_prompt[:1200]
    assert PromptFileService().read_version_system_prompt(draft_version).endswith("PROMPT_TAIL")
    assert draft_version.prompt_assets[0].content_path != published_version.prompt_assets[0].content_path
