from __future__ import annotations

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.database import Base
from app.core.errors import ApiError
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCreate, AgentRead
from app.schemas.system_setting import RuntimeSettingsUpdate
from app.schemas.tool import (
    AgentToolAssignment,
    ToolCreate,
    ToolExecutionSmokeRequest,
    ToolSavedTestCase,
    ToolTestRequest,
)
from app.services.agent_service import AgentService
from app.services.builtin_tools import (
    RAG_TOOL_TYPE,
    TOOL_EXECUTION_STRATEGY_HOST_CONTEXT,
    TOOL_EXECUTION_STRATEGY_SANDBOX,
)
from app.services.system_settings_service import SystemSettingsService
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
    user = User(email="tool-user@example.com", display_name="Tool User", role="user")
    admin = User(email="tool-admin@example.com", display_name="Tool Admin", role="admin")
    session.add_all([user, admin])
    await session.commit()
    return user, admin


async def use_local_tool_backends(session, admin) -> None:
    await SystemSettingsService(session).update_runtime_settings(
        admin,
        RuntimeSettingsUpdate(
            tool_execution_backend="local",
            tool_test_execution_backend="local",
        ),
        "req-local-tool-backends",
    )


@pytest.mark.asyncio
async def test_admin_can_create_test_and_attach_python_tools(session) -> None:
    user, admin = await make_users(session)
    await use_local_tool_backends(session, admin)
    tool = await ToolService(session).create_tool(
        admin,
        ToolCreate(
            name="입력 길이 계산기",
            description="입력 메시지 길이를 계산합니다.",
            script_code="def run(payload):\n    text = payload.get('input', '')\n    return {'length': len(text)}",
            test_cases_json=[
                ToolSavedTestCase(
                    id="length-basic",
                    name="기본 길이",
                    input_message="abcde",
                    payload={"input": "abcde"},
                )
            ],
        ),
        "req-tool",
    )
    tested = await ToolService(session).test_tool(
        admin,
        tool.id,
        ToolTestRequest(input_message="abcde"),
    )
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="툴 사용 에이전트",
            short_description="tool",
            long_description="tool",
            system_prompt="Use attached tool results.",
            tool_ids=[tool.id],
        ),
        "req-agent",
    )
    await ToolService(session).assign_tools_to_agent_draft(
        user,
        agent.id,
        AgentToolAssignment(tool_ids=[tool.id]),
        "req-assign",
    )
    reloaded = await AgentRepository(session).get_agent(agent.id)
    read = AgentRead.model_validate(reloaded)

    assert tested["ok"] is True
    assert tested["result"] == {"length": 5}
    assert tested["execution_backend"] == "local"
    assert tested["runtime_metadata"]["backend"] == "local"
    assert tool.test_cases_json[0]["name"] == "기본 길이"
    assert tool.test_cases_json[0]["payload"] == {"input": "abcde"}
    assert read.versions[0].tools[0].name == "입력 길이 계산기"


@pytest.mark.asyncio
async def test_tool_development_is_admin_only_and_blocks_dangerous_scripts(session) -> None:
    user, admin = await make_users(session)
    service = ToolService(session)

    with pytest.raises(ApiError) as non_admin:
        await service.create_tool(
            user,
            ToolCreate(name="불가", script_code="def run(payload):\n    return 'bad'"),
            "req-tool",
        )
    with pytest.raises(ApiError) as invalid_script:
        await service.create_tool(
            admin,
            ToolCreate(name="위험 스크립트", script_code="def run(payload):\n    return open('x').read()"),
            "req-tool",
        )

    assert non_admin.value.code == "forbidden"
    assert invalid_script.value.code == "invalid_tool_script"


@pytest.mark.asyncio
async def test_tool_script_validation_reports_runtime_contract(session) -> None:
    _user, admin = await make_users(session)
    service = ToolService(session)

    invalid = await service.validate_tool_script(admin, "value = 1")
    syntax_error = await service.validate_tool_script(admin, "def run(payload):\n    return {")
    valid = await service.validate_tool_script(
        admin,
        'def run(payload):\n    """Return payload length."""\n    return {"length": len(payload.get("input", ""))}',
    )
    runtime = service.tool_runtime_info(admin)

    assert invalid["ok"] is False
    assert "run(payload)" in invalid["error"]
    assert syntax_error["ok"] is False
    assert syntax_error["details"]["language"] == "python"
    assert syntax_error["details"]["diagnostics"][0]["code"] == "python.syntax"
    assert syntax_error["details"]["diagnostics"][0]["line"] == 2
    assert valid["ok"] is True
    assert valid["details"]["language"] == "python"
    assert valid["details"]["diagnostics"] == []
    assert valid["details"]["entrypoint"] == "run(payload)"
    assert valid["details"]["derived_schema"] == {}
    assert any(item["code"] == "tool.legacy_payload" for item in valid["details"]["contract_warnings"])
    assert "langchain.tools.tool (decorator shim)" in runtime["packages"]
    assert "datetime" in runtime["package_options"]
    assert "pandas" in runtime["package_options"]
    assert "len" in runtime["builtins"]
    assert runtime["tool_type_options"][0]["id"] == "python"
    assert {item["id"] for item in runtime["package_status_options"]} >= {"available", "unavailable", "blocked"}


@pytest.mark.asyncio
async def test_tool_script_validation_blocks_undefined_python_names(session) -> None:
    _user, admin = await make_users(session)
    service = ToolService(session)
    top_level = """
from langchain.tools import tool
asdasd

@tool("keyword_detector", description="Detect keywords.")
def keyword_detector(input: str) -> dict:
    return {"input": input}
""".strip()
    function_body = """
from langchain.tools import tool

@tool("broken", description="References a missing value.")
def broken(input: str) -> dict:
    return {"value": missing_value}
""".strip()
    invalid_jamo = """
from langchain.tools import tool
ㅁㄴㅇㄴㅇ

@tool("broken", description="Contains invalid Python text.")
def broken(input: str) -> dict:
    return {"input": input}
""".strip()
    valid = """
from langchain.tools import tool

@tool("keyword_detector", description="Detect keywords.")
def keyword_detector(input: str, keywords: str = "urgent, risk") -> dict:
    text = str(input or "")
    items = [item.strip() for item in keywords.split(",") if item.strip()]

    def normalize(value: str) -> str:
        return value.lower()

    matches = []
    for item in items:
        keyword = normalize(item)
        if keyword in text.lower():
            matches.append(keyword)
    return {"matches": matches, "count": len(matches)}
""".strip()

    top_level_result = await service.validate_tool_script(admin, top_level)
    function_body_result = await service.validate_tool_script(admin, function_body)
    invalid_jamo_result = await service.validate_tool_script(admin, invalid_jamo)
    valid_result = await service.validate_tool_script(admin, valid)

    assert top_level_result["ok"] is False
    assert top_level_result["details"]["diagnostics"][0]["code"] == "python.undefined_name"
    assert top_level_result["details"]["diagnostics"][0]["line"] == 2
    assert "asdasd" in top_level_result["error"]
    assert function_body_result["ok"] is False
    assert function_body_result["details"]["diagnostics"][0]["code"] == "python.undefined_name"
    assert "missing_value" in function_body_result["error"]
    assert invalid_jamo_result["ok"] is False
    assert invalid_jamo_result["details"]["diagnostics"][0]["code"] == "python.undefined_name"
    assert "정의되지 않은 이름입니다" in invalid_jamo_result["error"]
    assert invalid_jamo_result["details"]["diagnostics"][0]["line"] == 2
    assert valid_result["ok"] is True


@pytest.mark.asyncio
async def test_admin_reports_opensandbox_default_and_can_smoke_test_local_backend(session, monkeypatch) -> None:
    monkeypatch.setenv("TOOL_EXECUTION_BACKEND", "opensandbox")
    monkeypatch.setenv("TOOL_TEST_EXECUTION_BACKEND", "opensandbox")
    monkeypatch.delenv("OPEN_SANDBOX_API_KEY", raising=False)
    monkeypatch.delenv("OPENSANDBOX_API_KEY", raising=False)
    get_settings.cache_clear()
    _user, admin = await make_users(session)
    service = ToolService(session)

    health = await service.execution_backend_health(admin)
    smoke = await service.smoke_test_execution_backend(
        admin,
        ToolExecutionSmokeRequest(execution_backend="local"),
    )

    assert health["tool_execution_backend"] == "opensandbox"
    assert health["tool_test_execution_backend"] == "opensandbox"
    assert health["opensandbox_configured"] is False
    assert smoke["ok"] is True
    assert smoke["execution_backend"] == "local"
    assert smoke["result"] == {"sum": 4}


@pytest.mark.asyncio
async def test_admin_can_register_langchain_style_python_tool(session) -> None:
    _user, admin = await make_users(session)
    await use_local_tool_backends(session, admin)
    service = ToolService(session)
    script = """
from langchain.tools import tool

@tool("calculator", description="Accepts a typed expression argument.")
def calc(expression: str, precision: int = 2) -> dict:
    \"\"\"Return the supplied calculation request.

    Args:
        expression: Arithmetic expression to calculate.
        precision: Decimal places to use.
    \"\"\"
    return {"expression": expression, "precision": precision}
""".strip()

    validation = await service.validate_tool_script(admin, script)
    tool = await service.create_tool(
        admin,
        ToolCreate(
            name="calculator",
            description="Accepts structured args.",
            script_code=script,
        ),
        "req-structured-tool",
    )
    result = await service.run_tool(tool, {"input": "1 + 2"})

    assert validation["ok"] is True
    assert validation["details"]["mode"] == "structured_kwargs"
    assert validation["details"]["input_schema_json"]["properties"]["expression"]["type"] == "string"
    assert validation["details"]["input_schema_json"]["properties"]["precision"]["default"] == 2
    assert tool.input_schema_json["required"] == ["expression"]
    assert result["ok"] is True
    assert result["result"] == {"expression": "1 + 2", "precision": 2}


@pytest.mark.asyncio
async def test_langchain_root_import_decorator_shim_validates_and_runs(session) -> None:
    _user, admin = await make_users(session)
    await use_local_tool_backends(session, admin)
    service = ToolService(session)
    script = """
import langchain

@langchain.tools.tool("echo_tool", description="Echo input through the decorator shim.")
def echo_tool(input: str) -> dict:
    return {"echo": input}
""".strip()

    validation = await service.validate_tool_script(admin, script)
    tool = await service.create_tool(
        admin,
        ToolCreate(
            name="langchain root import",
            description="Uses import langchain with the safe decorator shim.",
            script_code=script,
        ),
        "req-langchain-root-import",
    )
    result = await service.run_tool(tool, {"input": "hello"})

    assert validation["ok"] is True
    assert validation["details"]["entrypoint"] == "echo_tool(input: str)"
    assert result["ok"] is True
    assert result["result"] == {"echo": "hello"}


@pytest.mark.asyncio
async def test_structured_template_optional_dict_metadata_passes_pyright(session) -> None:
    _user, admin = await make_users(session)
    service = ToolService(session)
    script = """
from langchain.tools import tool

@tool("structured_input", description="Use this when the agent needs to structure user input and preserve metadata.")
def structured_input(input: str, metadata: dict | None = None) -> dict:
    user_input = str(input or "").strip()
    if not user_input:
        return {"error": "input is required"}

    metadata = metadata or {}
    return {
        "content": user_input,
        "length": len(user_input),
        "metadata": metadata,
    }
""".strip()

    validation = await service.validate_tool_script(admin, script)

    assert validation["ok"] is True
    assert validation["details"]["entrypoint"] == "structured_input(input: str, metadata: dict | None)"


@pytest.mark.asyncio
async def test_tool_registration_defaults_execution_strategy_by_tool_type(session) -> None:
    _user, admin = await make_users(session)
    service = ToolService(session)
    placeholder_script = "def run(payload):\n    return {'ok': True}"

    python_tool = await service.create_tool(
        admin,
        ToolCreate(name="Python 전략", script_code=placeholder_script),
        "req-python-strategy",
    )
    rag_tool = await service.create_tool(
        admin,
        ToolCreate(name="RAG 전략", tool_type=RAG_TOOL_TYPE, script_code=placeholder_script),
        "req-rag-strategy",
    )

    assert python_tool.execution_strategy == TOOL_EXECUTION_STRATEGY_SANDBOX
    assert rag_tool.execution_strategy == TOOL_EXECUTION_STRATEGY_HOST_CONTEXT


@pytest.mark.asyncio
async def test_contextual_tools_must_use_host_context_strategy(session) -> None:
    _user, admin = await make_users(session)
    service = ToolService(session)

    with pytest.raises(ApiError) as invalid_strategy:
        await service.create_tool(
            admin,
            ToolCreate(
                name="잘못된 RAG 전략",
                tool_type=RAG_TOOL_TYPE,
                execution_strategy=TOOL_EXECUTION_STRATEGY_SANDBOX,
                script_code="def run(payload):\n    return {'ok': True}",
            ),
            "req-invalid-rag-strategy",
        )

    assert invalid_strategy.value.code == "invalid_tool_execution_strategy"


@pytest.mark.asyncio
async def test_runtime_catalog_packages_can_run_without_selection(session) -> None:
    _user, admin = await make_users(session)
    await use_local_tool_backends(session, admin)
    service = ToolService(session)
    script = """
from datetime import datetime
from langchain.tools import tool

@tool("date_normalizer", description="Normalize ISO date text.")
def date_normalizer(date_text: str) -> dict:
    \"\"\"Normalize ISO date text.

    Args:
        date_text: ISO date string.
    \"\"\"
    parsed = datetime.fromisoformat(date_text)
    return {"year": parsed.year, "month": parsed.month, "day": parsed.day}
""".strip()

    validation = await service.validate_tool_script(admin, script)
    tool = await service.create_tool(
        admin,
        ToolCreate(
            name="날짜 정규화",
            description="날짜 문자열을 구조화합니다.",
            group_name="날짜/시간",
            script_code=script,
        ),
        "req-date-tool",
    )
    result = await service.run_tool(tool, {"date_text": "2026-06-02"})

    assert validation["ok"] is True
    assert validation["details"]["package_resolution"] == [
        {
            "name": "datetime",
            "status": "available",
            "reason": "런타임 패키지 카탈로그에 있어 import 가능합니다.",
        }
    ]
    assert validation["details"]["derived_schema"]["properties"]["date_text"]["type"] == "string"
    assert tool.group_name == "날짜/시간"
    assert tool.package_names == []
    assert result["ok"] is True
    assert result["result"] == {"year": 2026, "month": 6, "day": 2}

    pandas_script = """
import pandas as pd

def run(payload):
    frame = pd.DataFrame(payload.get("rows", []))
    return {"rows": len(frame), "columns": list(frame.columns)}
""".strip()
    pandas_validation = await service.validate_tool_script(admin, pandas_script)
    pandas_tool = await service.create_tool(
        admin,
        ToolCreate(
            name="Pandas 표 요약",
            description="rows payload를 DataFrame으로 요약합니다.",
            group_name="데이터 분석",
            script_code=pandas_script,
        ),
        "req-pandas-tool",
    )
    pandas_result = await service.run_tool(
        pandas_tool,
        {"rows": [{"name": "a", "score": 1}, {"name": "b", "score": 2}]},
    )

    assert pandas_validation["ok"] is True
    assert pandas_validation["details"]["package_resolution"] == [
        {
            "name": "pandas",
            "status": "available",
            "reason": "런타임 패키지 카탈로그에 있어 import 가능합니다.",
        }
    ]
    assert pandas_result["ok"] is True
    assert pandas_result["result"] == {"rows": 2, "columns": ["name", "score"]}


@pytest.mark.asyncio
async def test_unavailable_package_is_blocked_before_runtime(session) -> None:
    _user, admin = await make_users(session)
    await use_local_tool_backends(session, admin)
    service = ToolService(session)
    script = """
import remote_only_package

def run(payload):
    return {"package": "remote_only_package", "loaded": str(remote_only_package).startswith("<module")}
""".strip()

    blocked = await service.validate_tool_script(admin, script)
    with pytest.raises(ApiError) as create_error:
        await service.create_tool(
            admin,
            ToolCreate(
                name="원격 전용 패키지 확인",
                description="Rejects packages outside the runtime catalog.",
                package_names=["remote_only_package"],
                script_code=script,
            ),
            "req-remote-only-package",
        )

    assert blocked["ok"] is False
    assert "remote_only_package" in blocked["error"]
    assert blocked["details"]["package_resolution"] == [
        {
            "name": "remote_only_package",
            "status": "unavailable",
            "reason": "코드에서 import했지만 런타임 패키지 카탈로그에 없습니다.",
        }
    ]
    assert create_error.value.code == "invalid_tool_script"
    assert "remote_only_package" in str(create_error.value)
