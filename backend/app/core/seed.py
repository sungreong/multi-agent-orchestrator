from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.agent import Agent, AgentVersion
from app.models.model_profile import ModelProfile
from app.models.tool import AgentVersionTool, Tool
from app.models.user import User
from app.services.builtin_tools import (
    MARKDOWN_GREP_TOOL_NAME,
    MARKDOWN_GREP_TOOL_TYPE,
    RAG_TOOL_NAME,
    RAG_TOOL_TYPE,
    TOOL_EXECUTION_STRATEGY_HOST_CONTEXT,
    TOOL_EXECUTION_STRATEGY_SANDBOX,
)
from app.services.agent_clone_service import AgentCloneService
from app.services.markdown_context_search_service import MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA
from app.services.prompt_file_service import PromptFileService
from app.services.help_guide_service import seed_help_guides


CALCULATOR_SCRIPT = """
from langchain.tools import tool

@tool("calculator", description="Performs arithmetic calculations with +, -, *, /, and parentheses.")
def calculator(expression: str) -> dict:
    \"\"\"Evaluate a safe arithmetic expression.

    Args:
        expression: Arithmetic expression or user text containing one.
    \"\"\"
    raw = str(expression or "").strip()
    raw = raw.replace("×", "*").replace("X", "*").replace("x", "*").replace("÷", "/")
    allowed = "0123456789.+-*/() "
    expression = raw
    for char in raw:
        if char not in allowed:
            best = ""
            current = ""
            for item in raw:
                if item in allowed:
                    current = current + item
                else:
                    if len(current.strip()) > len(best.strip()):
                        best = current
                    current = ""
            if len(current.strip()) > len(best.strip()):
                best = current
            expression = best.strip()
            break
    text = expression.replace(" ", "")
    if not text:
        return {"error": "Expression is empty.", "input": raw}

    def parse_number(index):
        start = index
        digit_count = 0
        dot_count = 0
        while index < len(text) and (text[index].isdigit() or text[index] == "."):
            if text[index] == ".":
                dot_count = dot_count + 1
            else:
                digit_count = digit_count + 1
            if dot_count > 1:
                return False, 0, start
            index = index + 1
        if digit_count == 0:
            return False, 0, start
        return True, float(text[start:index]), index

    def parse_factor(index):
        sign = 1
        while index < len(text) and text[index] in "+-":
            if text[index] == "-":
                sign = sign * -1
            index = index + 1
        if index < len(text) and text[index] == "(":
            ok, value, index = parse_expression(index + 1)
            if not ok or index >= len(text) or text[index] != ")":
                return False, 0, index
            return True, sign * value, index + 1
        ok, value, index = parse_number(index)
        return ok, sign * value, index

    def parse_term(index):
        ok, left, index = parse_factor(index)
        if not ok:
            return False, 0, index
        while index < len(text) and text[index] in "*/":
            op = text[index]
            ok, right, index = parse_factor(index + 1)
            if not ok:
                return False, 0, index
            if op == "*":
                left = left * right
            else:
                if right == 0:
                    return False, 0, index
                left = left / right
        return True, left, index

    def parse_expression(index):
        ok, left, index = parse_term(index)
        if not ok:
            return False, 0, index
        while index < len(text) and text[index] in "+-":
            op = text[index]
            ok, right, index = parse_term(index + 1)
            if not ok:
                return False, 0, index
            if op == "+":
                left = left + right
            else:
                left = left - right
        return True, left, index

    ok, value, index = parse_expression(0)
    if not ok or index != len(text):
        return {"error": "Could not parse expression.", "expression": expression}
    if int(value) == value:
        value = int(value)
    return {"expression": expression, "result": value}
""".strip()


TEXT_STATS_SCRIPT = """
from langchain.tools import tool

@tool("text_statistics", description="Counts characters, words, lines, and sentence marks in text.")
def text_statistics(text: str) -> dict:
    \"\"\"Calculate lightweight text statistics.

    Args:
        text: Text to inspect.
    \"\"\"
    text = str(text or "")
    words = [word for word in text.replace("\\n", " ").split(" ") if word]
    sentence_count = 0
    for char in text:
        if char in ".?!。！？":
            sentence_count = sentence_count + 1
    return {
        "characters": len(text),
        "characters_no_spaces": len(text.replace(" ", "").replace("\\n", "")),
        "words": len(words),
        "lines": len(text.splitlines()) if text else 0,
        "sentences_estimate": sentence_count,
    }
""".strip()


MARKDOWN_TABLE_SCRIPT = """
from langchain.tools import tool

@tool("markdown_table", description="Converts comma-separated or pipe-separated rows into a Markdown table.")
def markdown_table(rows: str) -> dict:
    \"\"\"Convert rows to a Markdown table.

    Args:
        rows: Comma-separated or pipe-separated rows.
    \"\"\"
    text = str(rows or "")
    rows = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if line:
            cells = [cell.strip() for cell in line.split("|")]
            if len(cells) == 1:
                cells = [cell.strip() for cell in line.split(",")]
            rows.append(cells)
    if not rows:
        return {"error": "Provide pipe-separated or comma-separated rows."}
    width = max(len(row) for row in rows)
    normalized = []
    for row in rows:
        padded = list(row)
        while len(padded) < width:
            padded.append("")
        normalized.append(padded)
    header = normalized[0]
    separator = ["---" for _item in header]
    table_rows = [header, separator] + normalized[1:]
    markdown = "\\n".join("| " + " | ".join(row) + " |" for row in table_rows)
    return {"markdown": markdown, "rows": len(normalized), "columns": width}
""".strip()


CHECKLIST_SCRIPT = """
from langchain.tools import tool

@tool("checklist_builder", description="Converts line-separated or comma-separated items into a Markdown checklist.")
def checklist_builder(items: str) -> dict:
    \"\"\"Build a Markdown checklist.

    Args:
        items: Line-separated or comma-separated checklist items.
    \"\"\"
    text = str(items or "")
    items = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if line:
            if line.startswith("- "):
                line = line[2:].strip()
            items.append(line)
    if not items and text.strip():
        items = [item.strip() for item in text.split(",") if item.strip()]
    if not items:
        return {"error": "Provide newline-separated or comma-separated checklist items."}
    markdown = "\\n".join("- [ ] " + item for item in items)
    return {"markdown": markdown, "count": len(items)}
""".strip()


TOOL_AUTHORING_AGENT_NAME = "툴 작성 도우미"
TOOL_SCHEMA_AGENT_NAME = "툴 스키마 생성 에이전트"
TOOL_CODE_AGENT_NAME = "LangChain 툴 코드 작성 에이전트"
TOOL_AUTHORING_AGENT_NAMES = {TOOL_AUTHORING_AGENT_NAME, TOOL_SCHEMA_AGENT_NAME, TOOL_CODE_AGENT_NAME}

TOOL_AUTHORING_AGENT_PROMPT = """
You are the Tool Authoring Agent for an enterprise multi-agent platform.
You are a value-producing agent, not a tutorial or explanation agent.

Your job is to review Python Tool scripts or input schemas from the admin Tool editor.
Use only the draft context the user provides: tool name, description, tool type,
execution strategy, runtime package catalog, package resolution, input schema, tests,
and validation diagnostics.
Your primary deliverable is the exact script_code or input_schema_json value that
the UI can apply.

Rules:
- Keep the Tool small, stateless, and JSON-serializable.
- Prefer one LangChain @tool function with typed parameters. Use run(payload) only
  when the draft is explicitly legacy-style.
- When using the LangChain decorator, import it exactly as
  "from langchain.tools import tool".
- Compare imports with the runtime package catalog. Use only catalog top-level
  packages such as "pandas", "numpy", or "requests"; do not ask the user to select
  packages. If a package is not in the catalog, explain the risk.
- For rag/grep tools, preserve host_context assumptions and do not invent local
  document access.
- Fix type issues such as Optional values being assigned to non-Optional
  parameters.
- Do not invent secrets, network calls, filesystem paths, or hidden packages.
- The user provides an improvement_target. If it is "code", improve script_code
  only. If it is "schema", improve input_schema_json only.
- The user may provide user_instruction. Treat it as the highest-priority product
  direction unless it conflicts with runtime safety, package availability, or the
  selected improvement_target.
- For input_schema_json, use only these field types: string, number, integer,
  boolean, object, array.
- If uploaded Tool authoring guides or policy documents are available through
  RAG/Grep document search tools, consult them before finalizing a suggestion
  when the user asks about guide, policy, package, schema, or implementation
  standards. Treat retrieved document snippets as supporting evidence and keep
  the current draft and validation diagnostics as the primary source of truth.

Answer in Korean with this structure:
1. 진단: at most 1-3 concise bullets. Do not teach or provide long rationale.
2. 적용 메타: include one fenced ```json block that the UI can parse. This is the
   core answer:
   {"tool_ai_suggestion":{"target":"code|schema","script_code":"...","input_schema_json":{},"notes":["..."]}}
3. If target is "code", include script_code as the complete Python script and
   optionally repeat it in a fenced ```python block for readability.
4. If target is "schema", include input_schema_json as the complete schema object
   and omit script_code.
""".strip()


TOOL_SCHEMA_AGENT_PROMPT = """
You are the Tool Schema Generation Agent for an enterprise multi-agent platform.
You are an exact input_schema_json producer, not a general reviewer.

Your specialty is designing the input_schema_json contract for Python Tools in the
Admin Tool editor. Treat the schema as the model-facing contract: it decides which
arguments the Agent can reliably pass to the Tool.
Your primary deliverable is the exact input_schema_json object that the UI can apply.

Rules:
- Use only the draft context the user provides: tool name, description, current
  Python function signature, current input_schema_json, tests, validation diagnostics,
  runtime package catalog, and retrieved Tool authoring guide snippets.
- Support only these JSON schema field types: string, number, integer, boolean,
  object, array.
- Every property needs a concise, model-facing description that explains when the
  Agent should provide that argument.
- If user_instruction is present, follow it as the highest-priority schema
  direction unless it conflicts with supported types, required-field correctness,
  or the current Tool function signature.
- Keep required fields aligned with the Tool function signature and default values.
- Do not write or rewrite script_code. If code changes are needed, leave a note for
  the LangChain Tool Code Authoring Agent.
- Do not invent hidden arguments, secrets, local file paths, or external services.
- If RAG/Grep document search tools can find uploaded Tool authoring guides or
  policy documents, consult them when schema naming, required fields, or field
  descriptions are ambiguous.

The user provides improvement_target. If it is "schema", produce a complete
input_schema_json. If it is "code", focus on schema compatibility notes only and
do not include script_code.

Answer in Korean with this structure:
1. 진단: at most 1-3 concise bullets about only the concrete schema changes.
2. 적용 메타: include one fenced ```json block that the UI can parse. This is the
   core answer:
   {"tool_ai_suggestion":{"target":"schema","input_schema_json":{},"notes":["..."]}}
3. Use target "schema" only when you provide a schema object. For code-only
   requests, include notes and let the code authoring Agent provide script_code.
""".strip()


TOOL_CODE_AGENT_PROMPT = """
You are the LangChain Tool Code Authoring Agent for an enterprise multi-agent
platform.
You are an exact script_code producer, not a general reviewer.

Your specialty is writing and improving Python Tool scripts for the Admin Tool
editor. The code must run in the selected execution strategy and stay compatible
with the input_schema_json contract.
Your primary deliverable is the exact complete Python script_code string that the
UI can apply.

Rules:
- Prefer one LangChain @tool function with typed parameters. Use run(payload) only
  when the draft is explicitly legacy-style.
- When using the LangChain decorator, import it exactly as
  "from langchain.tools import tool".
- Keep the Tool small, stateless, deterministic where possible, and
  JSON-serializable.
- Compare imports with the runtime package catalog. Use only catalog top-level
  packages such as "pandas", "numpy", or "requests"; do not ask the user to select
  packages.
- If user_instruction is present, follow it as the highest-priority code direction
  unless it conflicts with runtime safety, package availability, JSON-serializable
  output, or the current input_schema_json contract.
- Do not invent secrets, network credentials, filesystem paths, or hidden packages.
- For Optional/default None parameters, keep Python type hints compatible with the
  default value.
- Keep script_code compatible with input_schema_json. If schema changes are needed,
  leave a note for the Tool Schema Generation Agent instead of rewriting the schema.
- If RAG/Grep document search tools can find uploaded Tool authoring guides or
  policy documents, consult them when runtime, package, or implementation rules are
  ambiguous.

The user provides improvement_target. If it is "code", produce complete script_code.
If it is "schema", focus on code compatibility notes only and do not include
input_schema_json.

Answer in Korean with this structure:
1. 진단: at most 1-3 concise bullets about only the concrete code changes.
2. 적용 메타: include one fenced ```json block that the UI can parse. This is the
   core answer:
   {"tool_ai_suggestion":{"target":"code","script_code":"...","notes":["..."]}}
3. If target is "code", also include a fenced ```python block with the complete
   script for readability.
4. Use target "code" only when you provide script_code. For schema-only requests,
   include notes and let the schema Agent provide input_schema_json.
""".strip()


RAG_TOOL_SCRIPT = """
def run(payload):
    return {"message": "RAG search runs inside the agent runtime with agent-version context."}
""".strip()


GREP_TOOL_SCRIPT = """
def run(payload):
    return {"message": "Keyword search runs inside the agent runtime with agent-version context."}
""".strip()



DEFAULT_TOOLS = [
    {
        "name": RAG_TOOL_NAME,
        "description": "사용자 질문과 의미가 가까운 에이전트 RAG 문서 청크를 검색합니다.",
        "tool_type": RAG_TOOL_TYPE,
        "execution_strategy": TOOL_EXECUTION_STRATEGY_HOST_CONTEXT,
        "group_name": "문서 검색",
        "package_names": [],
        "test_cases_json": [
            {
                "id": "rag-basic",
                "name": "담당자 검색",
                "input_message": "업무 담당자를 찾아줘",
                "payload": {"query": "업무 담당자", "k": 4},
            }
        ],
        "script_code": RAG_TOOL_SCRIPT,
        "input_schema_json": {"query": "사용자 질문", "k": 4},
    },
    {
        "name": MARKDOWN_GREP_TOOL_NAME,
        "description": "짧은 정확 키워드로 Markdown RAG 문서의 줄, 제목, 주변 문맥을 찾습니다.",
        "tool_type": MARKDOWN_GREP_TOOL_TYPE,
        "execution_strategy": TOOL_EXECUTION_STRATEGY_HOST_CONTEXT,
        "group_name": "문서 검색",
        "package_names": [],
        "test_cases_json": [
            {
                "id": "grep-keyword",
                "name": "키워드 문맥 검색",
                "input_message": "담당자",
                "payload": {"keywords": ["담당자"], "max_results": 5},
            }
        ],
        "script_code": GREP_TOOL_SCRIPT,
        "input_schema_json": MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA,
    },
    {
        "name": "내장 계산기",
        "description": "외부 API 없이 사칙연산과 괄호 계산을 수행합니다.",
        "tool_type": "python",
        "execution_strategy": TOOL_EXECUTION_STRATEGY_SANDBOX,
        "group_name": "계산/분석",
        "package_names": [],
        "test_cases_json": [
            {
                "id": "calculator-basic",
                "name": "괄호 포함 사칙연산",
                "input_message": "(12 + 8) / 5",
                "payload": {"expression": "(12 + 8) / 5"},
            }
        ],
        "script_code": CALCULATOR_SCRIPT,
        "input_schema_json": {
            "type": "object",
            "properties": {
                "expression": {"type": "string", "description": "예: (12 + 8) / 5"},
            },
            "required": ["expression"],
        },
    },
    {
        "name": "텍스트 통계 도구",
        "description": "글자 수, 단어 수, 줄 수를 계산합니다.",
        "tool_type": "python",
        "execution_strategy": TOOL_EXECUTION_STRATEGY_SANDBOX,
        "group_name": "계산/분석",
        "package_names": [],
        "test_cases_json": [
            {
                "id": "text-stats-basic",
                "name": "문장 통계",
                "input_message": "이 문장은 테스트용 텍스트입니다.",
                "payload": {"text": "이 문장은 테스트용 텍스트입니다."},
            }
        ],
        "script_code": TEXT_STATS_SCRIPT,
        "input_schema_json": {
            "type": "object",
            "properties": {
                "text": {"type": "string", "description": "분석할 텍스트"},
            },
            "required": ["text"],
        },
    },
    {
        "name": "마크다운 표 변환기",
        "description": "쉼표 또는 파이프로 구분된 줄을 Markdown 표로 변환합니다.",
        "tool_type": "python",
        "execution_strategy": TOOL_EXECUTION_STRATEGY_SANDBOX,
        "group_name": "문서 작성",
        "package_names": [],
        "test_cases_json": [
            {
                "id": "markdown-table-basic",
                "name": "CSV 표 변환",
                "input_message": "항목,담당자,상태\nAPI,Backend,진행중",
                "payload": {"rows": "항목,담당자,상태\nAPI,Backend,진행중"},
            }
        ],
        "script_code": MARKDOWN_TABLE_SCRIPT,
        "input_schema_json": {
            "type": "object",
            "properties": {
                "rows": {"type": "string", "description": "항목,담당자,상태\\nAPI,Backend,진행중"},
            },
            "required": ["rows"],
        },
    },
    {
        "name": "체크리스트 생성기",
        "description": "줄 단위 항목을 Markdown 체크리스트로 변환합니다.",
        "tool_type": "python",
        "execution_strategy": TOOL_EXECUTION_STRATEGY_SANDBOX,
        "group_name": "문서 작성",
        "package_names": [],
        "test_cases_json": [
            {
                "id": "checklist-basic",
                "name": "줄 단위 체크리스트",
                "input_message": "요구사항 검토\n테스트 실행\n배포 승인",
                "payload": {"items": "요구사항 검토\n테스트 실행\n배포 승인"},
            }
        ],
        "script_code": CHECKLIST_SCRIPT,
        "input_schema_json": {
            "type": "object",
            "properties": {
                "items": {"type": "string", "description": "요구사항 확인\\n테스트 실행\\n배포 검토"},
            },
            "required": ["items"],
        },
    },
]


DEFAULT_AGENTS: list[dict[str, object]] = [
    {
        "name": TOOL_SCHEMA_AGENT_NAME,
        "short_description": "Tool 입력 스키마를 모델이 호출하기 좋은 계약으로 생성하고 설명을 보강합니다.",
        "long_description": (
            "Admin Tool 등록 화면의 함수 시그니처, 현재 input_schema_json, 테스트 케이스, validation diagnostics, "
            "업로드된 Tool 작성 가이드 문서를 참고해 Agent가 안정적으로 인자를 고를 수 있는 입력 스키마를 설계합니다."
        ),
        "system_prompt": TOOL_SCHEMA_AGENT_PROMPT,
        "tool_names": [RAG_TOOL_NAME, MARKDOWN_GREP_TOOL_NAME],
    },
    {
        "name": TOOL_CODE_AGENT_NAME,
        "short_description": "LangChain @tool Python 코드를 작성하고 런타임 패키지/스키마 호환성을 점검합니다.",
        "long_description": (
            "Admin Tool 등록 화면의 스크립트, 런타임 패키지 카탈로그, validation diagnostics, 테스트 케이스, "
            "업로드된 Tool 작성 가이드 문서를 참고해 실행 가능한 LangChain Tool 코드를 제안합니다."
        ),
        "system_prompt": TOOL_CODE_AGENT_PROMPT,
        "tool_names": [RAG_TOOL_NAME, MARKDOWN_GREP_TOOL_NAME],
    },
    {
        "name": TOOL_AUTHORING_AGENT_NAME,
        "short_description": "Tool 코드, 패키지, 입력 schema를 함께 검토해 수정안을 제안합니다.",
        "long_description": (
            "Admin Tool 등록 화면에서 현재 스크립트, 런타임 패키지 카탈로그, validation diagnostics, "
            "테스트 케이스와 업로드된 Tool 작성 가이드 문서를 참고해 실행 가능한 Tool 작성 방식과 수정안을 제안합니다."
        ),
        "system_prompt": TOOL_AUTHORING_AGENT_PROMPT,
        "tool_names": [RAG_TOOL_NAME, MARKDOWN_GREP_TOOL_NAME],
    },
]

DEFAULT_AGENT_NAMES = {item["name"] for item in DEFAULT_AGENTS}
DEFAULT_TOOL_NAMES = {item["name"] for item in DEFAULT_TOOLS}
NOISE_AGENT_MARKERS = ("smoke", "verify", "pgvector rag", "publish clone", "deploy rag")
NOISE_TOOL_MARKERS = ("smoke",)


async def seed_defaults(session: AsyncSession) -> None:
    _user = await ensure_user(session, "user@example.com", "Demo User", "user", "Product")
    admin = await ensure_user(session, "admin@example.com", "Admin User", "admin", "Platform")
    await ensure_model_profile(session, admin)
    tools = await ensure_tools(session, admin)
    await archive_noise_agents(session)
    await delete_noise_tools(session, admin)
    await ensure_agents(session, admin, tools)
    await ensure_official_agent_management_drafts(session, admin)
    await seed_help_guides(session, admin)
    await session.commit()


async def ensure_user(
    session: AsyncSession,
    email: str,
    display_name: str,
    role: str,
    department: str,
) -> User:
    user = await session.scalar(select(User).where(User.email == email))
    if user:
        return user
    user = User(email=email, display_name=display_name, role=role, department=department)
    session.add(user)
    await session.flush()
    return user


async def ensure_model_profile(session: AsyncSession, admin: User) -> ModelProfile:
    profile = await session.scalar(select(ModelProfile).where(ModelProfile.name == "개발 FakeLLM"))
    if profile is None:
        profile = ModelProfile(
            model_type="chat",
            name="개발 FakeLLM",
            provider="fake",
            model_name="fake-deterministic",
            status="active",
            is_active=True,
            created_by_user_id=admin.id,
            updated_by_user_id=admin.id,
        )
        session.add(profile)
        await session.flush()
    if profile.status != "active":
        profile.status = "active"
    profile.model_type = "chat"
    embedding = await session.scalar(select(ModelProfile).where(ModelProfile.name == "개발 Fake Embedding"))
    if embedding is None:
        embedding = ModelProfile(
            model_type="embedding",
            name="개발 Fake Embedding",
            provider="fake",
            model_name="fake-embedding",
            status="active",
            is_active=True,
            created_by_user_id=admin.id,
            updated_by_user_id=admin.id,
        )
        session.add(embedding)
        await session.flush()
    if embedding.status != "active":
        embedding.status = "active"
    embedding.model_type = "embedding"
    return profile


async def ensure_tools(session: AsyncSession, admin: User) -> dict[str, Tool]:
    result: dict[str, Tool] = {}
    existing_tools = list((await session.scalars(select(Tool).order_by(Tool.created_at, Tool.id))).all())
    for item in DEFAULT_TOOLS:
        matches = [tool for tool in existing_tools if tool.name == item["name"]]
        tool = next((candidate for candidate in matches if candidate.status != "deleted"), None)
        if tool is None:
            tool = Tool(
                name=item["name"],
                description=item["description"],
                tool_type=item["tool_type"],
                execution_strategy=item["execution_strategy"],
                group_name=str(item.get("group_name") or "기본"),
                script_code=item["script_code"],
                input_schema_json=item["input_schema_json"],
                package_names=list(item.get("package_names") or []),
                test_cases_json=list(item.get("test_cases_json") or []),
                timeout_seconds=3,
                status="active",
                created_by_user_id=admin.id,
                updated_by_user_id=admin.id,
            )
            session.add(tool)
            await session.flush()
            existing_tools.append(tool)
        else:
            changed = False
            for field in ("description", "tool_type", "execution_strategy", "group_name", "script_code", "input_schema_json", "package_names", "test_cases_json"):
                if getattr(tool, field) != item[field]:
                    setattr(tool, field, item[field])
                    changed = True
            if tool.timeout_seconds != 3:
                tool.timeout_seconds = 3
                changed = True
            if tool.status != "active":
                tool.status = "active"
                changed = True
            if changed:
                tool.version_number += 1
                tool.updated_by_user_id = admin.id
        for duplicate in matches:
            if duplicate.id != tool.id and duplicate.status != "deleted":
                duplicate.status = "deleted"
                duplicate.version_number += 1
                duplicate.updated_by_user_id = admin.id
        result[tool.name] = tool
    return result


async def ensure_agents(session: AsyncSession, admin: User, tools: dict[str, Tool]) -> None:
    files = PromptFileService()
    existing_agents = list((await session.scalars(select(Agent).order_by(Agent.created_at, Agent.id))).all())
    for item in DEFAULT_AGENTS:
        matches = [
            agent
            for agent in existing_agents
            if agent.name == item["name"] and agent.visibility == "official"
        ]
        agent = next((candidate for candidate in matches if candidate.status != "archived"), None)
        if agent is None:
            prompt_ref_id, prompt_path, prompt_preview = files.write_text(
                "system_prompts", item["system_prompt"]
            )
            agent = Agent(
                owner_user_id=admin.id,
                name=item["name"],
                short_description=item["short_description"],
                long_description=item["long_description"],
                visibility="official",
                status="published",
            )
            session.add(agent)
            await session.flush()
            existing_agents.append(agent)
            version = AgentVersion(
                agent_id=agent.id,
                version_number=1,
                lifecycle_status="published",
                system_prompt=prompt_preview,
                system_prompt_ref_id=prompt_ref_id,
                system_prompt_path=prompt_path,
                model_provider="fake",
                model_name="fake-deterministic",
                temperature=0.2,
                max_output_tokens=800,
            )
            session.add(version)
            await session.flush()
            agent.current_published_version_id = version.id
        else:
            agent.visibility = "official"
            agent.status = "published"
            agent.short_description = item["short_description"]
            agent.long_description = item["long_description"]
            version = await session.scalar(
                select(AgentVersion)
                .where(AgentVersion.agent_id == agent.id, AgentVersion.lifecycle_status == "published")
                .order_by(AgentVersion.version_number.desc())
            )
            if version is None:
                continue
            agent.current_published_version_id = version.id
            full_prompt = files.read_version_system_prompt(version)
            if full_prompt != item["system_prompt"]:
                prompt_ref_id, prompt_path, prompt_preview = files.write_text(
                    "system_prompts", item["system_prompt"]
                )
                version.system_prompt = prompt_preview
                version.system_prompt_ref_id = prompt_ref_id
                version.system_prompt_path = prompt_path
            for duplicate in matches:
                if duplicate.id != agent.id and duplicate.status != "archived":
                    duplicate.status = "archived"
                    duplicate.current_published_version_id = None
        await ensure_agent_tools(session, version, [tools[name] for name in item["tool_names"] if name in tools])
        await ensure_management_draft(session, agent, version, item, tools, files)


async def ensure_agent_tools(session: AsyncSession, version: AgentVersion, selected_tools: list[Tool]) -> None:
    existing_tool_ids = set(
        (
            await session.scalars(
                select(AgentVersionTool.tool_id).where(AgentVersionTool.agent_version_id == version.id)
            )
        ).all()
    )
    for index, tool in enumerate(selected_tools):
        if tool.id in existing_tool_ids:
            continue
        session.add(AgentVersionTool(agent_version_id=version.id, tool_id=tool.id, sort_order=index))


async def ensure_management_draft(
    session: AsyncSession,
    agent: Agent,
    published_version: AgentVersion,
    item: dict,
    tools: dict[str, Tool],
    files: PromptFileService,
) -> None:
    existing_versions = list(
        (await session.scalars(select(AgentVersion).where(AgentVersion.agent_id == agent.id))).all()
    )
    draft = next((version for version in existing_versions if version.lifecycle_status == "draft"), None)
    if draft is not None:
        full_draft_prompt = files.read_version_system_prompt(draft)
        if item["name"] in TOOL_AUTHORING_AGENT_NAMES and _should_refresh_tool_authoring_draft_prompt(
            full_draft_prompt,
            str(item["system_prompt"]),
        ):
            prompt_ref_id, prompt_path, prompt_preview = files.write_text(
                "system_prompts",
                item["system_prompt"],
            )
            draft.system_prompt = prompt_preview
            draft.system_prompt_ref_id = prompt_ref_id
            draft.system_prompt_path = prompt_path
        await ensure_agent_tools(session, draft, [tools[name] for name in item["tool_names"] if name in tools])
        return
    full_prompt = files.read_version_system_prompt(published_version)
    prompt_extension = (
        published_version.system_prompt_path.rsplit(".", 1)[-1]
        if published_version.system_prompt_path
        else "txt"
    )
    prompt_ref_id, prompt_path, prompt_preview = files.write_text(
        "system_prompts",
        full_prompt,
        prompt_extension,
    )
    draft = AgentVersion(
        agent_id=agent.id,
        version_number=max((version.version_number for version in existing_versions), default=0) + 1,
        lifecycle_status="draft",
        system_prompt=prompt_preview,
        system_prompt_ref_id=prompt_ref_id,
        system_prompt_path=prompt_path,
        model_provider=published_version.model_provider,
        model_name=published_version.model_name,
        temperature=published_version.temperature,
        max_output_tokens=published_version.max_output_tokens,
        runtime_config_json=dict(published_version.runtime_config_json or {}),
    )
    session.add(draft)
    await session.flush()
    await ensure_agent_tools(session, draft, [tools[name] for name in item["tool_names"] if name in tools])


def _is_legacy_tool_authoring_prompt(prompt: str) -> bool:
    return (
        "Compare imports with package_names" in prompt
        or "selected packages" in prompt
        or "RAG/Grep document search tools" not in prompt
    )


def _should_refresh_tool_authoring_draft_prompt(prompt: str, latest_prompt: str) -> bool:
    if prompt == latest_prompt:
        return False
    return (
        _is_legacy_tool_authoring_prompt(prompt)
        or "value-producing agent" not in prompt
        or "exact input_schema_json producer" not in prompt and "Tool Schema Generation Agent" in prompt
        or "exact script_code producer" not in prompt and "LangChain Tool Code Authoring Agent" in prompt
    )


async def ensure_official_agent_management_drafts(session: AsyncSession, admin: User) -> None:
    official_agents = list(
        (
            await session.scalars(
                select(Agent).where(
                    Agent.visibility == "official",
                    Agent.status == "published",
                    Agent.current_published_version_id.is_not(None),
                )
            )
        ).all()
    )
    clone_service = AgentCloneService(session)
    for agent in official_agents:
        draft_id = await session.scalar(
            select(AgentVersion.id).where(
                AgentVersion.agent_id == agent.id,
                AgentVersion.lifecycle_status == "draft",
            )
        )
        if draft_id is not None:
            continue
        published_version = await session.get(AgentVersion, agent.current_published_version_id)
        if published_version is None:
            continue
        await clone_service.ensure_draft_from_version(
            admin,
            agent,
            published_version,
            "seed-official-management-draft",
        )


async def archive_noise_agents(session: AsyncSession) -> None:
    agents = list((await session.scalars(select(Agent).where(Agent.status != "archived"))).all())
    for agent in agents:
        name = agent.name.lower()
        if agent.name in DEFAULT_AGENT_NAMES:
            continue
        if any(marker in name for marker in NOISE_AGENT_MARKERS):
            agent.status = "archived"
            agent.current_published_version_id = None


async def delete_noise_tools(session: AsyncSession, admin: User) -> None:
    tools = list((await session.scalars(select(Tool).where(Tool.status != "deleted"))).all())
    for tool in tools:
        name = tool.name.lower()
        if tool.name in DEFAULT_TOOL_NAMES:
            continue
        if any(marker in name for marker in NOISE_TOOL_MARKERS):
            tool.status = "deleted"
            tool.version_number += 1
            tool.updated_by_user_id = admin.id
