from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.core.seed import (
    TOOL_AUTHORING_AGENT_NAME,
    TOOL_CODE_AGENT_NAME,
    TOOL_SCHEMA_AGENT_NAME,
    seed_defaults,
)
from app.models.agent import Agent, AgentVersion, PublishRequest
from app.models.tool import Tool
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.services.builtin_tools import (
    MARKDOWN_GREP_TOOL_NAME,
    RAG_TOOL_NAME,
    TOOL_EXECUTION_STRATEGY_HOST_CONTEXT,
    TOOL_EXECUTION_STRATEGY_SANDBOX,
)
from app.services.prompt_file_service import PromptFileService
from app.services.tool_service import ToolService


def _required_payload_keys(schema):
    required = schema.get("required")
    if isinstance(required, list):
        return [str(item) for item in required]
    if schema and schema.get("type") != "object":
        return [key for key, value in schema.items() if not isinstance(value, dict)]
    return []


@pytest.fixture()
async def session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as db:
        yield db
    await engine.dispose()


@pytest.mark.asyncio
async def test_seed_defaults_adds_offline_tools_and_tool_authoring_agent(session) -> None:
    await seed_defaults(session)
    await seed_defaults(session)

    users = list((await session.scalars(select(User))).all())
    tools = list((await session.scalars(select(Tool))).all())
    agents = list((await session.scalars(select(Agent))).all())
    tool_names = {tool.name for tool in tools}
    published_agents = await AgentRepository(session).list_published()
    expected_authoring_agents = {
        TOOL_SCHEMA_AGENT_NAME,
        TOOL_CODE_AGENT_NAME,
        TOOL_AUTHORING_AGENT_NAME,
    }

    assert sum(1 for user in users if user.email == "admin@example.com") == 1
    assert {
        RAG_TOOL_NAME,
        MARKDOWN_GREP_TOOL_NAME,
        "내장 계산기",
        "텍스트 통계 도구",
        "마크다운 표 변환기",
        "체크리스트 생성기",
    }.issubset(tool_names)
    assert expected_authoring_agents.issubset({agent.name for agent in agents})
    assert not published_agents
    pending = (await session.scalars(select(PublishRequest).where(PublishRequest.status == "pending"))).all()
    assert len(pending) == len(expected_authoring_agents)
    for agent_name in expected_authoring_agents:
        agent = next(agent for agent in agents if agent.name == agent_name)
        authoring_agent = await AgentRepository(session).get_agent(agent.id)
        version_tool_names = {
            version.lifecycle_status: {tool.name for tool in version.tools}
            for version in authoring_agent.versions
        }
        assert {RAG_TOOL_NAME, MARKDOWN_GREP_TOOL_NAME}.issubset(version_tool_names["pending_review"])
        assert {RAG_TOOL_NAME, MARKDOWN_GREP_TOOL_NAME}.issubset(version_tool_names["draft"])


@pytest.mark.asyncio
async def test_seed_defaults_adds_tool_authoring_agent_prompt(session) -> None:
    await seed_defaults(session)

    agent = await session.scalar(select(Agent).where(Agent.name == TOOL_AUTHORING_AGENT_NAME))
    versions = list(
        (
            await session.scalars(
                select(AgentVersion)
                .where(AgentVersion.agent_id == agent.id)
                .order_by(AgentVersion.version_number)
            )
        ).all()
    )
    published = next(version for version in versions if version.lifecycle_status == "pending_review")
    draft = next(version for version in versions if version.lifecycle_status == "draft")

    assert agent.visibility == "private"
    assert agent.status == "draft"
    assert len(versions) == 2
    assert "Tool Authoring Agent" in published.system_prompt
    assert "runtime package catalog" in published.system_prompt
    full_prompt = PromptFileService().read_version_system_prompt(published)
    draft_prompt = PromptFileService().read_version_system_prompt(draft)
    assert "RAG/Grep document search tools" in full_prompt
    assert "value-producing agent" in full_prompt
    assert "RAG/Grep document search tools" in draft_prompt

    schema_agent = await session.scalar(select(Agent).where(Agent.name == TOOL_SCHEMA_AGENT_NAME))
    schema_published = await session.scalar(
        select(AgentVersion).where(
            AgentVersion.agent_id == schema_agent.id,
            AgentVersion.lifecycle_status == "pending_review",
        )
    )
    code_agent = await session.scalar(select(Agent).where(Agent.name == TOOL_CODE_AGENT_NAME))
    code_published = await session.scalar(
        select(AgentVersion).where(
            AgentVersion.agent_id == code_agent.id,
            AgentVersion.lifecycle_status == "pending_review",
        )
    )
    assert "Tool Schema Generation Agent" in PromptFileService().read_version_system_prompt(schema_published)
    assert "input_schema_json" in PromptFileService().read_version_system_prompt(schema_published)
    assert "exact input_schema_json producer" in PromptFileService().read_version_system_prompt(schema_published)
    assert "LangChain Tool Code Authoring Agent" in PromptFileService().read_version_system_prompt(code_published)
    assert "script_code" in PromptFileService().read_version_system_prompt(code_published)
    assert "exact script_code producer" in PromptFileService().read_version_system_prompt(code_published)


@pytest.mark.asyncio
async def test_seed_defaults_backfills_official_agent_management_draft(session) -> None:
    admin = User(email="legacy-admin@example.com", display_name="Legacy Admin", role="admin")
    session.add(admin)
    await session.flush()
    agent = Agent(
        owner_user_id=admin.id,
        name="레거시 공식 에이전트",
        short_description="legacy official",
        long_description="legacy official",
        visibility="official",
        status="published",
    )
    session.add(agent)
    await session.flush()
    published = AgentVersion(
        agent_id=agent.id,
        version_number=1,
        lifecycle_status="published",
        system_prompt="Legacy official prompt.",
    )
    session.add(published)
    await session.flush()
    agent.current_published_version_id = published.id
    await session.commit()

    await seed_defaults(session)

    reloaded = await AgentRepository(session).get_agent(agent.id)
    draft = next(version for version in reloaded.versions if version.lifecycle_status == "draft")

    assert reloaded.current_published_version_id == published.id
    assert draft.version_number == 2
    assert draft.system_prompt == "Legacy official prompt."


@pytest.mark.asyncio
async def test_seed_defaults_preserves_review_snapshot(session) -> None:
    await seed_defaults(session)
    agent = await session.scalar(select(Agent).where(Agent.name == TOOL_AUTHORING_AGENT_NAME))
    version = await session.scalar(
        select(AgentVersion).where(
            AgentVersion.agent_id == agent.id,
            AgentVersion.lifecycle_status == "pending_review",
        )
    )
    version.system_prompt = "stale prompt"
    version.system_prompt_path = ""
    await session.commit()

    await seed_defaults(session)
    refreshed = await session.scalar(
        select(AgentVersion).where(
            AgentVersion.agent_id == agent.id,
            AgentVersion.lifecycle_status == "pending_review",
        )
    )

    assert refreshed.system_prompt == "stale prompt"


@pytest.mark.asyncio
async def test_seed_defaults_marks_document_tools_as_host_context(session) -> None:
    await seed_defaults(session)

    tools = {tool.name: tool for tool in (await session.scalars(select(Tool))).all()}

    assert tools[RAG_TOOL_NAME].execution_strategy == TOOL_EXECUTION_STRATEGY_HOST_CONTEXT
    assert tools[MARKDOWN_GREP_TOOL_NAME].execution_strategy == TOOL_EXECUTION_STRATEGY_HOST_CONTEXT
    assert tools["내장 계산기"].execution_strategy == TOOL_EXECUTION_STRATEGY_SANDBOX


@pytest.mark.asyncio
async def test_seed_defaults_adds_tool_test_cases_that_match_schema(session) -> None:
    await seed_defaults(session)

    tools = list((await session.scalars(select(Tool))).all())

    assert tools
    for tool in tools:
        assert tool.test_cases_json
        required_keys = _required_payload_keys(tool.input_schema_json)
        for case in tool.test_cases_json:
            payload = case["payload"]
            assert all(key in payload for key in required_keys), tool.name


@pytest.mark.asyncio
async def test_seeded_calculator_tool_runs_without_external_api(session) -> None:
    await seed_defaults(session)
    tool = await session.scalar(select(Tool).where(Tool.name == "내장 계산기"))

    result = await ToolService(session).run_tool(
        tool,
        {"input": "계산해줘: (12 + 8) / 5"},
    )

    assert result["ok"] is True
    assert result["result"] == {"expression": "(12 + 8) / 5", "result": 4}


@pytest.mark.asyncio
async def test_seeded_calculator_treats_x_as_multiplication(session) -> None:
    await seed_defaults(session)
    tool = await session.scalar(select(Tool).where(Tool.name == "내장 계산기"))

    result = await ToolService(session).run_tool(
        tool,
        {"input": "10x15 + 1111 에 대한 답"},
    )

    assert result["ok"] is True
    assert result["result"] == {"expression": "10*15 + 1111", "result": 1261}


@pytest.mark.asyncio
async def test_seed_defaults_refreshes_builtin_tool_scripts(session) -> None:
    await seed_defaults(session)
    tool = await session.scalar(select(Tool).where(Tool.name == "내장 계산기"))
    old_version = tool.version_number
    tool.script_code = "def run(payload):\n    return {'stale': True}"
    await session.commit()

    await seed_defaults(session)
    refreshed = await session.scalar(select(Tool).where(Tool.name == "내장 계산기"))
    result = await ToolService(session).run_tool(refreshed, {"input": "calculate: (12 + 8) / 5"})

    assert refreshed.version_number == old_version + 1
    assert result["ok"] is True
    assert result["result"] == {"expression": "(12 + 8) / 5", "result": 4}
