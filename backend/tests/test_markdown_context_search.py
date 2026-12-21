from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.models.tool import Tool
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCreate
from app.schemas.tool import AgentToolAssignment
from app.services.agent_service import AgentService
from app.services.builtin_tools import (
    MARKDOWN_GREP_TOOL_NAME,
    MARKDOWN_GREP_TOOL_TYPE,
    RAG_TOOL_NAME,
    RAG_TOOL_TYPE,
    contextual_tool_payload,
    run_contextual_tool,
)
from app.services.markdown_context_search_service import (
    MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA,
    MarkdownContextSearchService,
    extract_markdown_keywords,
)
from app.services.tool_service import ToolService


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
    user = User(email="grep-user@example.com", display_name="Grep User", role="user")
    admin = User(email="grep-admin@example.com", display_name="Grep Admin", role="admin")
    session.add_all([user, admin])
    await session.commit()
    await ensure_document_search_tools(session, admin)
    return user, admin


async def ensure_document_search_tools(session, admin):
    if await session.scalar(select(Tool).where(Tool.name == RAG_TOOL_NAME)) is None:
        session.add(
            Tool(
                name=RAG_TOOL_NAME,
                description="Search indexed docs.",
                tool_type=RAG_TOOL_TYPE,
                script_code="def run(payload):\n    return {}",
                input_schema_json={"query": "사용자 질문", "k": 4},
                created_by_user_id=admin.id,
                updated_by_user_id=admin.id,
            )
        )
    if await session.scalar(select(Tool).where(Tool.name == MARKDOWN_GREP_TOOL_NAME)) is None:
        session.add(
            Tool(
                name=MARKDOWN_GREP_TOOL_NAME,
                description="Search Markdown keywords.",
                tool_type=MARKDOWN_GREP_TOOL_TYPE,
                script_code="def run(payload):\n    return {}",
                input_schema_json=MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA,
                created_by_user_id=admin.id,
                updated_by_user_id=admin.id,
            )
        )
    await session.commit()


async def create_agent_with_markdown_asset(session, user, content: str):
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="Markdown 검색 에이전트",
            short_description="grep",
            long_description="grep",
            system_prompt="Answer from attached documents.",
        ),
        "req-grep-agent",
    )
    asset = await AgentService(session).create_text_prompt_asset(
        user,
        agent.id,
        "refund",
        "md",
        content,
        "rag",
        "req-grep-asset",
    )
    return agent, asset


@pytest.mark.asyncio
async def test_markdown_context_search_returns_section_context_and_ignores_code(session) -> None:
    user, _admin = await make_users(session)
    _agent, asset = await create_agent_with_markdown_asset(
        session,
        user,
        "\n".join(
            [
                "# 환불 정책",
                "환불 정책은 결제 후 7일 이내에만 가능합니다. 영수증 번호를 확인하세요.",
                "```python",
                "SECRET_TOKEN = '환불'",
                "```",
                "",
                "## 배송",
                "배송 정책은 제주 지역 추가 배송비를 설명합니다.",
            ]
        ),
    )

    service = MarkdownContextSearchService(session)
    ignored = await service.search(asset.agent_version_id, ["SECRET_TOKEN"])
    results = await service.search(
        asset.agent_version_id,
        ["환불", "영수증"],
        context_mode="section",
        match_mode="all",
    )
    paragraph_results = await service.search(
        asset.agent_version_id,
        ["환불", "배송"],
        context_mode="paragraph",
        match_mode="all",
        context_lines=0,
    )

    assert ignored == []
    assert paragraph_results == []
    assert len(results) == 1
    assert results[0].file_name == "refund.md"
    assert results[0].heading_path == ["환불 정책"]
    assert results[0].start_line == 1
    assert results[0].matched_keywords == ["환불", "영수증"]
    assert {
        "line": 2,
        "text": "환불 정책은 결제 후 7일 이내에만 가능합니다. 영수증 번호를 확인하세요.",
    } in results[0].matched_lines
    assert "결제 후 7일" in results[0].excerpt


@pytest.mark.asyncio
async def test_markdown_grep_tool_auto_attaches_and_runs_with_agent_context(session) -> None:
    user, _admin = await make_users(session)
    agent, _asset = await create_agent_with_markdown_asset(
        session,
        user,
        "# 릴리스\nRELEASE_CANARY 키워드는 단계적 배포 감시 정책을 나타냅니다.",
    )
    reloaded = await AgentRepository(session).get_agent(agent.id)
    version = reloaded.versions[0]
    grep_tool = next(tool for tool in version.tools if tool.name == MARKDOWN_GREP_TOOL_NAME)

    result = await AgentService(session).run_version_tool(
        version,
        grep_tool,
        "RELEASE_CANARY 상태를 찾아줘",
        agent.name,
    )

    assert {tool.name for tool in version.tools} >= {RAG_TOOL_NAME, MARKDOWN_GREP_TOOL_NAME}
    assert result["ok"] is True
    assert result["input"]["keywords"][0] == "RELEASE_CANARY"
    assert result["result"]["search_type"] == "keyword_grep"
    assert result["result"]["matches"][0]["heading_path"] == ["릴리스"]
    assert "단계적 배포" in result["result"]["matches"][0]["excerpt"]


@pytest.mark.asyncio
async def test_markdown_grep_tool_hardens_model_payload_options(session) -> None:
    user, _admin = await make_users(session)
    agent, asset = await create_agent_with_markdown_asset(
        session,
        user,
        "\n".join(
            [
                "# 운영 점검",
                "일반 본문입니다.",
                "```text",
                "SECRET_FLAG는 코드 블록 안에만 있습니다.",
                "```",
            ]
        ),
    )
    reloaded = await AgentRepository(session).get_agent(agent.id)
    version = reloaded.versions[0]
    grep_tool = next(tool for tool in version.tools if tool.name == MARKDOWN_GREP_TOOL_NAME)

    result = await run_contextual_tool(
        session,
        agent_version_id=version.id,
        tool=grep_tool,
        input_message="SECRET_FLAG 찾아줘",
        payload={
            "query": "SECRET_FLAG 찾아줘",
            "keywords": ["SECRET_FLAG", ""],
            "prompt_asset_ids": [asset.id, "", asset.id],
            "context_lines": "not-a-number",
            "max_results": "999",
            "ignore_code_blocks": "false",
        },
    )

    assert result["ok"] is True
    assert result["result"]["prompt_asset_ids"] == [asset.id]
    assert result["result"]["matches"][0]["prompt_asset_id"] == asset.id
    assert result["result"]["matches"][0]["matched_keywords"] == ["SECRET_FLAG"]


@pytest.mark.asyncio
async def test_rag_tool_respects_asset_filter_and_clamps_top_k(session) -> None:
    user, _admin = await make_users(session)
    agent, allowed_asset = await create_agent_with_markdown_asset(
        session,
        user,
        "ALLOWED_RAG_TOKEN 문서는 선택된 문서입니다.",
    )
    await AgentService(session).create_text_prompt_asset(
        user,
        agent.id,
        "blocked-rag",
        "md",
        "BLOCKED_RAG_TOKEN 문서는 필터 밖 문서입니다.",
        "rag",
        "req-blocked-rag-asset",
    )
    reloaded = await AgentRepository(session).get_agent(agent.id)
    version = reloaded.versions[0]
    rag_tool = next(tool for tool in version.tools if tool.name == RAG_TOOL_NAME)

    result = await run_contextual_tool(
        session,
        agent_version_id=version.id,
        tool=rag_tool,
        input_message="BLOCKED_RAG_TOKEN ALLOWED_RAG_TOKEN 찾아줘",
        payload={
            "query": "BLOCKED_RAG_TOKEN ALLOWED_RAG_TOKEN",
            "prompt_asset_ids": [allowed_asset.id],
            "k": "999",
        },
    )

    assert result["ok"] is True
    assert result["result"]["top_k"] == 20
    assert {item["prompt_asset_id"] for item in result["result"]["matches"]} == {
        allowed_asset.id
    }


@pytest.mark.asyncio
async def test_agent_service_exposes_markdown_grep_search_for_studio_testing(session) -> None:
    user, _admin = await make_users(session)
    agent, asset = await create_agent_with_markdown_asset(
        session,
        user,
        "# 담당자\n개발 담당자는 현업 검증 담당자와 배포 시간을 확인합니다.",
    )

    version, results, keywords, next_offset = await AgentService(session).search_markdown_grep(
        user,
        agent.id,
        "담당자",
        version_id=asset.agent_version_id,
        prompt_asset_ids=[asset.id],
        max_results=4,
    )

    assert next_offset is None
    assert version.id == asset.agent_version_id
    assert keywords == ["담당자"]
    assert len(results) == 1
    assert results[0].start_line == 1
    assert results[0].matched_keywords == ["담당자"]
    assert "개발 담당자" in results[0].excerpt


@pytest.mark.asyncio
async def test_rag_documents_force_rag_and_grep_tools_on_save_and_test(session) -> None:
    user, _admin = await make_users(session)
    agent, _asset = await create_agent_with_markdown_asset(
        session,
        user,
        "# 운영\nALWAYS_SELECTED 문서는 두 검색 도구가 같이 필요합니다.",
    )

    await ToolService(session).assign_tools_to_agent_draft(
        user,
        agent.id,
        AgentToolAssignment(tool_ids=[]),
        "req-remove-required-tools",
    )
    reloaded = await AgentRepository(session).get_agent(agent.id)
    version = reloaded.versions[0]
    result = await AgentService(session).run_agent_test(
        user,
        agent.id,
        "ALWAYS_SELECTED 찾아줘",
        version.id,
        tool_ids=[],
    )

    assert {tool.name for tool in version.tools} == {RAG_TOOL_NAME, MARKDOWN_GREP_TOOL_NAME}
    assert {tool["tool_type"] for tool in result["tool_results"]} == {RAG_TOOL_TYPE, MARKDOWN_GREP_TOOL_TYPE}


def test_extract_markdown_keywords_keeps_short_exact_terms() -> None:
    assert extract_markdown_keywords('"RELEASE_CANARY" 환불은 며칠까지 가능해?')[:2] == [
        "RELEASE_CANARY",
        "환불",
    ]


def test_contextual_tool_payload_rewrites_rag_query_and_grep_keywords() -> None:
    rag_payload = contextual_tool_payload(
        {"tool_type": RAG_TOOL_TYPE, "input_schema_json": {"query": "사용자 질문", "k": 4}},
        "문서에서 정책 담당자는 누구야? 근거도 알려줘",
    )
    grep_payload = contextual_tool_payload(
        {"tool_type": MARKDOWN_GREP_TOOL_TYPE, "input_schema_json": MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA},
        "문서에서 담당자는 누구야? 알려줘",
    )

    assert rag_payload["original_query"] == "문서에서 정책 담당자는 누구야? 근거도 알려줘"
    assert rag_payload["query"] == "정책 담당자"
    assert rag_payload["query_keywords"] == ["정책 담당자", "정책", "담당자"]
    assert grep_payload["keywords"] == ["담당자"]
