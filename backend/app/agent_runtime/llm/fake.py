from __future__ import annotations

import asyncio
import json
import re
from ast import literal_eval
from collections.abc import AsyncIterator

from app.agent_runtime.streaming import split_stream_tokens


class FakeLLMClient:
    async def generate(self, *, system_prompt: str, user_input: str, agent_name: str) -> str:
        chunks = [
            chunk
            async for chunk in self.generate_stream(
                system_prompt=system_prompt,
                user_input=user_input,
                agent_name=agent_name,
            )
        ]
        return "".join(chunks)

    async def generate_stream(
        self, *, system_prompt: str, user_input: str, agent_name: str
    ) -> AsyncIterator[str]:
        answer = deterministic_fake_answer(system_prompt, user_input, agent_name) or (
            f"'{user_input}'에 대해 검토했습니다. 실행 가능한 다음 단계를 우선 제안합니다."
        )
        for token in split_stream_tokens(answer):
            yield token
            await asyncio.sleep(0)


def deterministic_fake_answer(system_prompt: str, user_input: str, agent_name: str = "") -> str:
    tool_authoring_answer = _tool_authoring_answer(system_prompt, user_input, agent_name)
    tool_selection_answer = _tool_selection_answer(system_prompt, user_input)
    planner_answer = _planner_answer(system_prompt, user_input, agent_name)
    synthesis_answer = _synthesis_answer(system_prompt, user_input, agent_name)
    tool_answer = _answer_from_tool_context(system_prompt)
    history_answer = _answer_from_history(system_prompt, user_input)
    return tool_authoring_answer or tool_selection_answer or planner_answer or synthesis_answer or tool_answer or history_answer


def _tool_authoring_answer(system_prompt: str, user_input: str, agent_name: str) -> str:
    specialty = _tool_authoring_specialty(system_prompt, agent_name)
    if not specialty:
        return ""
    target = _tool_authoring_target(user_input, specialty)
    user_instruction = _tool_authoring_user_instruction(user_input)
    if target == "schema":
        if specialty == "code":
            return _tool_authoring_notes_answer(
                "schema",
                [
                    "입력 스키마 개선 요청이므로 코드 변경은 제안하지 않았습니다.",
                    "함수 시그니처와 스키마 required 값이 맞는지 함께 확인하세요.",
                ],
            )
        schema = _improved_input_schema(user_input)
        notes = [
            "현재 함수 인자에 맞춰 입력 스키마 설명과 required 계약을 정리했습니다.",
            "지원 타입은 string, number, integer, boolean, object, array 범위로 유지했습니다.",
        ]
        if user_instruction:
            notes.insert(0, f"사용자 지시 반영: {user_instruction[:120]}")
        metadata = json.dumps(
            {"tool_ai_suggestion": {"target": "schema", "input_schema_json": schema, "notes": notes}},
            ensure_ascii=False,
            indent=2,
        )
        return (
            "진단:\n"
            + "\n".join(f"- {note}" for note in notes)
            + "\n\n적용 메타:\n"
            + f"```json\n{metadata}\n```"
        )

    if specialty == "schema":
        return _tool_authoring_notes_answer(
            "code",
            [
                "코드 개선 요청이므로 스키마 객체는 변경하지 않았습니다.",
                "현재 스키마 필드가 코드 인자와 호환되는지 검토했습니다.",
            ],
        )

    script = _first_fenced_block(user_input, ("python", "py")) or _starter_tool_script(user_input)
    notes = []
    if "metadata: dict = None" in script:
        script = script.replace("metadata: dict = None", "metadata: dict | None = None")
        notes.append("`metadata` 기본값이 None이므로 타입을 `dict | None`으로 맞췄습니다.")
    if "from langchain.tools import tool" in script or "import langchain" in script:
        notes.append("LangChain decorator import는 런타임 shim과 카탈로그 기준으로 검증됩니다.")
    if "@tool" in script and "from langchain.tools import tool" not in script:
        script = "from langchain.tools import tool\n\n" + script.lstrip()
        notes.append("@tool decorator import를 추가했습니다.")
    if "return None" in script:
        notes.append("Tool은 JSON 직렬화 가능한 dict/list/string/number를 반환하는 편이 안전합니다.")
    if not notes:
        notes.append("현재 구조를 유지하되 import는 런타임 패키지 카탈로그 기준으로 확인하세요.")
    if user_instruction:
        notes.insert(0, f"사용자 지시 반영: {user_instruction[:120]}")
    metadata = json.dumps(
        {"tool_ai_suggestion": {"target": "code", "script_code": script.strip(), "notes": notes}},
        ensure_ascii=False,
        indent=2,
    )
    return (
        "진단:\n"
        + "\n".join(f"- {note}" for note in notes)
        + "\n\n수정안:\n"
        + f"```python\n{script.strip()}\n```\n\n"
        + "적용 메타:\n"
        + f"```json\n{metadata}\n```"
    )


def _tool_authoring_specialty(system_prompt: str, agent_name: str) -> str:
    prompt = system_prompt.lower()
    if agent_name == "LangChain 툴 코드 작성 에이전트" or "you are the langchain tool code authoring agent" in prompt:
        return "code"
    if agent_name == "툴 스키마 생성 에이전트" or "you are the tool schema generation agent" in prompt:
        return "schema"
    if agent_name == "툴 작성 도우미" or "you are the tool authoring agent" in prompt:
        return "general"
    if "exact script_code producer" in prompt:
        return "code"
    if "exact input_schema_json producer" in prompt:
        return "schema"
    return ""


def _tool_authoring_notes_answer(target: str, notes: list[str]) -> str:
    metadata = json.dumps(
        {"tool_ai_suggestion": {"target": target, "notes": notes}},
        ensure_ascii=False,
        indent=2,
    )
    return (
        "진단:\n"
        + "\n".join(f"- {note}" for note in notes)
        + "\n\n적용 메타:\n"
        + f"```json\n{metadata}\n```"
    )

def _tool_authoring_target(user_input: str, specialty: str = "") -> str:
    if re.search(r'"improvement_target"\s*:\s*"schema"', user_input) or re.search(r'"target"\s*:\s*"schema"', user_input):
        return "schema"
    if re.search(r'"improvement_target"\s*:\s*"code"', user_input) or re.search(r'"target"\s*:\s*"code"', user_input):
        return "code"
    text = user_input.lower()
    if specialty == "schema" and any(marker in text for marker in ("schema", "input_schema", "input schema", "json schema")):
        return "schema"
    if specialty == "code" and any(marker in text for marker in ("code", "script", "python", "langchain", "@tool", "function")):
        return "code"
    if any(marker in text for marker in ("schema", "input_schema", "input schema", "json schema")) and not any(
        marker in text for marker in ("script_code", "python script", "code only")
    ):
        return "schema"
    return "code"

def _tool_authoring_user_instruction(user_input: str) -> str:
    for block in _fenced_blocks(user_input, ("json",)):
        try:
            parsed = json.loads(block)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            instruction = parsed.get("user_instruction")
            if isinstance(instruction, str) and instruction.strip():
                return instruction.strip()
    return ""

def _improved_input_schema(user_input: str) -> dict:
    schema = _schema_from_user_input(user_input)
    if not schema:
        schema = _schema_from_function_signature(user_input) or _schema_from_requested_fields(user_input)
    properties = schema.get("properties") if isinstance(schema, dict) else None
    if not isinstance(properties, dict) or not properties:
        return {
            "type": "object",
            "properties": {
                "input": {
                    "type": "string",
                    "description": "User request text that the agent should pass to this tool.",
                }
            },
            "required": ["input"],
        }
    required = schema.get("required")
    next_schema = dict(schema)
    next_schema["type"] = "object"
    next_schema["properties"] = {
        str(key): _improved_schema_property(str(key), value)
        for key, value in properties.items()
    }
    if not isinstance(required, list):
        next_schema["required"] = list(next_schema["properties"].keys())
    return next_schema


def _schema_from_function_signature(user_input: str) -> dict:
    match = re.search(r"def\s+\w+\s*\(([^)]*)\)", user_input)
    if not match:
        return {}
    properties = {}
    required = []
    for raw_param in match.group(1).split(","):
        param = raw_param.strip()
        if not param or param.startswith("*") or param in {"self", "cls"}:
            continue
        name, annotation, default = _parse_signature_param(param)
        if not name:
            continue
        field = {
            "type": _python_annotation_to_schema_type(annotation),
            "description": _schema_description(name, _python_annotation_to_schema_type(annotation)),
        }
        default_value = _json_safe_default(default)
        if default and default_value is not _NO_DEFAULT:
            field["default"] = default_value
        if not default:
            required.append(name)
        properties[name] = field
    if not properties:
        return {}
    return {"type": "object", "properties": properties, "required": required}


_NO_DEFAULT = object()

def _parse_signature_param(param: str) -> tuple[str, str, str]:
    left, separator, default = param.partition("=")
    name, annotation_separator, annotation = left.strip().partition(":")
    return name.strip(), annotation.strip() if annotation_separator else "", default.strip() if separator else ""

def _python_annotation_to_schema_type(annotation: str) -> str:
    normalized = annotation.lower().replace(" ", "")
    if "int" in normalized:
        return "integer"
    if "float" in normalized or "double" in normalized:
        return "number"
    if "bool" in normalized:
        return "boolean"
    if "dict" in normalized or "mapping" in normalized:
        return "object"
    if "list" in normalized or "tuple" in normalized or "set" in normalized:
        return "array"
    return "string"

def _json_safe_default(default: str) -> object:
    if not default:
        return _NO_DEFAULT
    if default in {"None", "null"}:
        return None
    try:
        return literal_eval(default)
    except (SyntaxError, ValueError):
        return default.strip("\"'")

def _schema_from_requested_fields(user_input: str) -> dict:
    text = user_input.lower()
    candidates = {
        "url": "string",
        "timeout_seconds": "integer",
        "expression": "string",
        "precision": "integer",
        "metadata": "object",
    }
    properties = {
        name: {"type": field_type, "description": _schema_description(name, field_type)}
        for name, field_type in candidates.items()
        if name in text
    }
    if not properties:
        return {}
    required = [
        name
        for name in properties
        if _field_marked_required(text, name) or (name in {"url", "expression", "input"} and not _field_marked_optional(text, name))
    ]
    return {"type": "object", "properties": properties, "required": required}

def _field_marked_required(text: str, name: str) -> bool:
    compact = text.replace("-", "_")
    return any(marker in compact for marker in (
        f"required field: {name}",
        f"{name} is required",
        f"{name} required",
        f"{name}은 필수",
        f"{name} 필수",
    ))

def _field_marked_optional(text: str, name: str) -> bool:
    compact = text.replace("-", "_")
    return any(marker in compact for marker in (
        f"optional field: {name}",
        f"{name} is optional",
        f"{name} optional",
        f"{name}은 선택",
        f"{name} 선택",
    ))


def _schema_from_user_input(user_input: str) -> dict:
    for block in _fenced_blocks(user_input, ("json",)):
        try:
            parsed = json.loads(block)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict) and isinstance(parsed.get("input_schema_json"), dict):
            return parsed["input_schema_json"]
    return {}


def _improved_schema_property(key: str, value: object) -> dict:
    supported_types = {"string", "number", "integer", "boolean", "object", "array"}
    if isinstance(value, dict):
        field = dict(value)
    else:
        field = {"type": _json_schema_type(value)}
    field_type = field.get("type")
    if field_type not in supported_types:
        field_type = "string"
    field["type"] = field_type
    description = field.get("description")
    if not isinstance(description, str) or not description.strip():
        field["description"] = _schema_description(key, str(field_type))
    return field


def _json_schema_type(value: object) -> str:
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "number"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "object"
    return "string"


def _schema_description(key: str, field_type: str) -> str:
    if key == "url":
        return "HTTP or HTTPS URL that the agent should fetch with this tool."
    if key == "timeout_seconds":
        return "Optional request timeout in seconds. Provide it only when the user asks for a custom timeout."
    if key == "expression":
        return "Arithmetic expression that the agent should calculate or verify."
    if key == "precision":
        return "Optional decimal precision for numeric output. Omit it unless the user asks for rounding."
    if key in {"input", "query", "text"}:
        return "User request text that the agent should pass to this tool."
    if key in {"metadata", "context"}:
        return "Optional runtime metadata that can refine how the tool handles the request."
    return f"{key} value expected by the tool as a {field_type}."


def _first_fenced_block(text: str, languages: tuple[str, ...]) -> str:
    blocks = _fenced_blocks(text, languages)
    return blocks[0] if blocks else ""


def _fenced_blocks(text: str, languages: tuple[str, ...]) -> list[str]:
    language_pattern = "|".join(re.escape(language) for language in languages)
    return [
        match.group(1).strip()
        for match in re.finditer(rf"```(?:{language_pattern})\s*([\s\S]*?)```", text, re.IGNORECASE)
        if match.group(1).strip()
    ]


def _starter_tool_script(user_input: str = "") -> str:
    text = user_input.lower()
    if ("requests" in text or "fetch_url" in text) and "url" in text:
        return """from langchain.tools import tool
import requests

@tool("fetch_url_status", description="Fetch a URL and return the HTTP status code and response length.")
def fetch_url_status(url: str, timeout_seconds: int | None = None) -> dict:
    \"\"\"Fetch a URL and summarize the response.

    Args:
        url: HTTP or HTTPS URL to request.
        timeout_seconds: Optional request timeout in seconds.
    \"\"\"
    target = str(url or "").strip()
    if not target:
        return {"error": "url is required"}
    timeout = timeout_seconds if timeout_seconds is not None else 10
    response = requests.get(target, timeout=timeout)
    return {
        "url": target,
        "status_code": response.status_code,
        "response_length": len(response.content),
    }
"""
    return """from langchain.tools import tool

@tool("tool_name", description="Describe when the agent should use this tool.")
def tool_name(input: str) -> dict:
    \"\"\"Handle a single text input and return a small JSON object.\"\"\"
    text = str(input or "").strip()
    if not text:
        return {"error": "input is required"}
    return {"content": text, "length": len(text)}
"""


def _tool_selection_answer(system_prompt: str, user_input: str) -> str:
    if "worker tool selector" not in system_prompt.lower():
        return ""
    tools = _available_tools(system_prompt)
    selected = []
    rejected = []
    routing_text = _normalize_tool_text(user_input)
    for tool in tools:
        tool_id = str(tool.get("tool_id") or "")
        tool_name = str(tool.get("tool_name") or "")
        if not tool_id:
            continue
        if _fake_tool_needed(tool, routing_text):
            selected.append(tool_id)
        else:
            rejected.append(
                {
                    "tool_id": tool_id,
                    "tool_name": tool_name,
                    "reason": "not_needed_for_current_task",
                }
            )
    return json.dumps(
        {"selected_tool_ids": selected, "rejected_tools": rejected},
        ensure_ascii=False,
    )


def _available_tools(system_prompt: str) -> list[dict]:
    marker = "# Available Tools JSON"
    next_marker = "# Output JSON Schema"
    if marker not in system_prompt:
        return []
    text = system_prompt.split(marker, 1)[1]
    if next_marker in text:
        text = text.split(next_marker, 1)[0]
    try:
        tools = json.loads(text.strip())
    except json.JSONDecodeError:
        return []
    return tools if isinstance(tools, list) else []


def _fake_tool_needed(tool: dict, routing_text: str) -> bool:
    tool_text = _normalize_tool_text(
        " ".join(
            [
                str(tool.get("tool_name", "")),
                str(tool.get("description", "")),
                str(tool.get("tool_type", "")),
            ]
        )
    )
    if any(keyword in str(tool.get("tool_type", "")).lower() for keyword in ("rag", "grep")):
        return _contains_any(routing_text, DOCUMENT_TOOL_KEYWORDS)
    if _contains_any(tool_text, CALCULATION_TOOL_MARKERS):
        return _needs_arithmetic_tool(routing_text)
    if _contains_any(tool_text, CHECKLIST_TOOL_MARKERS):
        return _contains_any(routing_text, CHECKLIST_REQUEST_KEYWORDS)
    if _contains_any(tool_text, TABLE_MARKDOWN_TOOL_MARKERS):
        return _contains_any(routing_text, TABLE_MARKDOWN_REQUEST_KEYWORDS)
    if _contains_any(tool_text, TEXT_STATS_TOOL_MARKERS):
        return _contains_any(routing_text, TEXT_STATS_REQUEST_KEYWORDS)
    return _contains_any(routing_text, _tool_name_tokens(tool_text))


def _tool_name_tokens(tool_text: str) -> tuple[str, ...]:
    return tuple(token for token in re.findall(r"[0-9a-zA-Z가-힣_]+", tool_text) if len(token) >= 3)


def _normalize_tool_text(value: str) -> str:
    text = str(value or "").lower().replace("×", "*")
    return re.sub(r"(?<=\d)x(?=\d)", "*", text)


def _needs_arithmetic_tool(text: str) -> bool:
    if re.search(r"\d+\s*[\+\-\*/]\s*\d+", text):
        return True
    return _contains_any(text, ARITHMETIC_REQUEST_KEYWORDS)


def _planner_answer(system_prompt: str, user_input: str, agent_name: str) -> str:
    if agent_name != "멀티에이전트 실행 플래너":
        return ""
    candidates = _candidate_agents(system_prompt)
    if not candidates:
        return json.dumps({"strategy": "parallel", "tasks": []}, ensure_ascii=False)
    routing_text = "\n".join([_recent_conversation(system_prompt), user_input])
    selected = _select_planner_candidates(candidates, routing_text)
    strategy = "sequential" if len(selected) > 1 and _contains_any(user_input, SEQUENTIAL_KEYWORDS) else "parallel"
    selected = _order_planner_candidates(selected, routing_text, strategy)
    rejected_agents = _rejected_planner_candidates(candidates, selected, routing_text)
    tasks = [
        {
            "agent_version_id": candidate["agent_version_id"],
            "question": (
                f"중앙 에이전트 전달 질문: '{user_input}'에 대해 "
                f"{candidate.get('agent_name', 'Agent')}의 역할과 프롬프트 지식만 사용해 독립적으로 답변하세요."
            ),
            "order": index + 1,
            "reason": _planner_reason(candidate, routing_text),
            "requires_tool": _selected_task_requires_tool(candidate, routing_text),
            "tool_need": _selected_task_tool_need(candidate, routing_text),
            "confidence": 0.86,
        }
        for index, candidate in enumerate(selected)
    ]
    return json.dumps(
        {
            "strategy": strategy,
            "planning_summary": "후보 에이전트의 도메인 설명, 문서 힌트, 도구 필요성을 기준으로 선택했습니다.",
            "tasks": tasks,
            "rejected_agents": rejected_agents,
        },
        ensure_ascii=False,
    )


def _candidate_agents(system_prompt: str) -> list[dict]:
    marker = "# Candidate Agents JSON"
    next_marker = "# Output JSON Schema"
    if marker not in system_prompt:
        return []
    text = system_prompt.split(marker, 1)[1]
    if next_marker in text:
        text = text.split(next_marker, 1)[0]
    text = text.strip()
    try:
        candidates = json.loads(text)
    except json.JSONDecodeError:
        return []
    return candidates if isinstance(candidates, list) else []


def _recent_conversation(system_prompt: str) -> str:
    marker = "# Recent Conversation"
    next_marker = "# Candidate Agents JSON"
    if marker not in system_prompt:
        return ""
    text = system_prompt.split(marker, 1)[1]
    if next_marker in text:
        text = text.split(next_marker, 1)[0]
    return text.strip()


def _select_planner_candidates(candidates: list[dict], routing_text: str) -> list[dict]:
    normalized_text = _normalize(routing_text)
    if _contains_any(normalized_text, ALL_PERSPECTIVE_KEYWORDS):
        return candidates
    scored = [(candidate, _candidate_score(candidate, normalized_text)) for candidate in candidates]
    selected = [candidate for candidate, score in scored if score > 0]
    if selected:
        return selected
    non_calculators = [candidate for candidate in candidates if not _candidate_is_calculator(candidate)]
    fallback_pool = non_calculators or candidates
    return [max(fallback_pool, key=lambda candidate: _candidate_score(candidate, normalized_text))]


def _order_planner_candidates(candidates: list[dict], routing_text: str, strategy: str) -> list[dict]:
    if len(candidates) <= 1 or strategy != "sequential":
        return candidates
    if not any(_candidate_is_calculator(candidate) and _calculator_is_needed(candidate, routing_text) for candidate in candidates):
        return candidates
    return sorted(
        candidates,
        key=lambda candidate: (
            0 if _candidate_is_calculator(candidate) else 1,
            candidates.index(candidate),
        ),
    )


def _candidate_is_calculator(candidate: dict) -> bool:
    parts = [
        str(candidate.get("agent_name", "")),
        str(candidate.get("short_description", "")),
        str(candidate.get("system_prompt_excerpt", "")),
        " ".join(str(item) for item in candidate.get("selection_hints", [])),
    ]
    for tool in candidate.get("tools", []):
        if isinstance(tool, dict):
            parts.extend(
                [
                    str(tool.get("name", "")),
                    str(tool.get("description", "")),
                    str(tool.get("tool_type", "")),
                ]
            )
    return _contains_any(_normalize(" ".join(parts)), ROLE_KEYWORDS["계산"])


def _candidate_score(candidate: dict, routing_text: str) -> int:
    candidate_text = _candidate_search_text(candidate)
    if _candidate_is_calculator(candidate) and not _calculator_is_needed(candidate, routing_text):
        return 0
    score = 0
    name = _normalize(str(candidate.get("agent_name", "")))
    if name and name in routing_text:
        score += 6
    for token in re.findall(r"[0-9a-zA-Z가-힣]+", routing_text):
        if len(token) >= 2 and token in candidate_text:
            score += 1
    for keyword, role_markers in ROLE_KEYWORDS.items():
        if keyword not in routing_text:
            continue
        if any(marker in candidate_text for marker in role_markers):
            score += 4
    if re.search(r"\d+\s*[\+\-\*/xX]\s*\d+", routing_text) and _contains_any(
        candidate_text,
        ROLE_KEYWORDS["계산"],
    ):
        score += 5
    return score


def _candidate_search_text(candidate: dict) -> str:
    parts = [
        str(candidate.get("agent_name", "")),
        str(candidate.get("short_description", "")),
        str(candidate.get("long_description", "")),
        str(candidate.get("system_prompt_excerpt", "")),
        " ".join(str(item) for item in candidate.get("prompt_asset_excerpts", [])),
        " ".join(str(item) for item in candidate.get("selection_hints", [])),
    ]
    for tool in candidate.get("tools", []):
        if isinstance(tool, dict):
            parts.extend(
                [
                    str(tool.get("name", "")),
                    str(tool.get("description", "")),
                    str(tool.get("tool_type", "")),
                ]
            )
    return _normalize(" ".join(parts))


def _planner_reason(candidate: dict, routing_text: str) -> str:
    candidate_text = _candidate_search_text(candidate)
    if _contains_any(_normalize(routing_text), ALL_PERSPECTIVE_KEYWORDS):
        return "user_requested_all_perspectives"
    for keyword, markers in ROLE_KEYWORDS.items():
        if keyword in _normalize(routing_text) and any(marker in candidate_text for marker in markers):
            return f"matched_{keyword}"
    return "matched_agent_description"


def _rejected_planner_candidates(
    candidates: list[dict],
    selected: list[dict],
    routing_text: str,
) -> list[dict]:
    selected_ids = {candidate.get("agent_version_id") for candidate in selected}
    return [
        {
            "agent_version_id": candidate.get("agent_version_id", ""),
            "reason": _planner_rejection_reason(candidate, routing_text),
        }
        for candidate in candidates
        if candidate.get("agent_version_id") not in selected_ids
    ]


def _planner_rejection_reason(candidate: dict, routing_text: str) -> str:
    if _candidate_is_calculator(candidate) and not _calculator_is_needed(candidate, routing_text):
        return "not_needed_no_explicit_arithmetic_or_formula_check"
    if _candidate_score(candidate, _normalize(routing_text)) <= 0:
        return "agent_domain_or_tools_do_not_match_question"
    return "more_specific_agent_selected"


def _selected_task_requires_tool(candidate: dict, routing_text: str) -> bool:
    return bool(candidate.get("tools")) and _candidate_is_calculator(candidate) and _calculator_is_needed(
        candidate,
        routing_text,
    )


def _selected_task_tool_need(candidate: dict, routing_text: str) -> str:
    if not _selected_task_requires_tool(candidate, routing_text):
        return ""
    return "explicit_arithmetic_or_formula_check"


def _calculator_is_needed(candidate: dict, routing_text: str) -> bool:
    text = _normalize(routing_text)
    agent_name = _normalize(str(candidate.get("agent_name", "")))
    if agent_name and agent_name in text:
        return True
    if re.search(r"\d+\s*[\+\-\*/xX]\s*\d+", text):
        return True
    return _contains_any(text, ARITHMETIC_REQUEST_KEYWORDS)


def _answer_from_tool_context(system_prompt: str) -> str:
    for line in system_prompt.splitlines():
        if not line.startswith("- ") or ": " not in line:
            continue
        tool_name, raw_value = line[2:].split(": ", 1)
        try:
            value = literal_eval(raw_value)
        except (SyntaxError, ValueError):
            continue
        if not isinstance(value, dict) or "result" not in value:
            continue
        result = value["result"]
        expression = value.get("expression")
        if expression:
            return _format_answer_with_evidence(str(expression), str(result))
        if "계산" not in tool_name.lower() and "calc" not in tool_name.lower():
            continue
        return f"답변: {result}입니다.\n\n근거:\n- 계산 도구 결과가 {result}입니다."
    return ""


def _answer_from_history(system_prompt: str, user_input: str) -> str:
    asks_reason = "이유" in user_input or "why" in user_input.lower()
    if _is_short_correction(user_input) and "# Recent Conversation" in system_prompt:
        previous_user, previous_assistant = _last_history_pair(system_prompt)
        if previous_assistant:
            return (
                "답변: 직전 답변을 기준으로 다시 검토해야 합니다. "
                f"이전 답변은 '{previous_assistant}'였고, 현재 사용자는 '{user_input}'라고 정정했습니다.\n\n"
                "근거:\n"
                f"- 직전 사용자 질문: {previous_user or '확인된 이전 사용자 질문 없음'}\n"
                "- 현재 입력은 단독 질문이 아니라 이전 답변에 대한 후속 정정입니다."
            )
    if not asks_reason or "# Recent Conversation" not in system_prompt:
        return ""
    matches = re.findall(
        r"([0-9][0-9+\-*/(). ]*)\s*=\s*(-?[0-9]+(?:\.[0-9]+)?)",
        system_prompt,
    )
    if not matches:
        return ""
    expression, result = matches[-1]
    expression = expression.strip()
    return _format_answer_with_evidence(expression, result)


def _is_short_correction(user_input: str) -> bool:
    text = _normalize(user_input).strip()
    return len(text) <= 40 and _contains_any(text, CORRECTION_KEYWORDS)


def _last_history_pair(system_prompt: str) -> tuple[str, str]:
    messages = []
    for line in system_prompt.splitlines():
        match = re.match(r"(user|assistant|system|message):\s*(.+)", line.strip(), re.IGNORECASE)
        if match:
            messages.append((match.group(1).lower(), match.group(2).strip()))
    previous_user = next((content for role, content in reversed(messages) if role == "user"), "")
    previous_assistant = next((content for role, content in reversed(messages) if role == "assistant"), "")
    return previous_user, previous_assistant


def _synthesis_answer(system_prompt: str, user_input: str, agent_name: str) -> str:
    if agent_name != "멀티에이전트 종합 답변 에이전트":
        return ""
    matches = re.findall(
        r"계산 근거:\s*([0-9][0-9+\-*/(). ]*)\s*=\s*(-?[0-9]+(?:\.[0-9]+)?)",
        system_prompt,
    )
    if matches:
        expression, result = matches[-1]
        return _format_answer_with_evidence(expression.strip(), result)
    calculation_failures = re.findall(r"계산 실패:\s*(.+)", system_prompt)
    if calculation_failures:
        return (
            "답변: 계산식을 파싱할 수 없어 결과를 확정할 수 없습니다.\n\n"
            "근거:\n"
            f"- {calculation_failures[-1].strip()}"
        )
    outputs = _unique_worker_outputs(system_prompt)
    if not outputs:
        return f"답변: '{user_input}'에 대해 확인된 근거가 부족합니다.\n\n근거:\n- 선택된 에이전트의 유효한 답변이 없습니다."
    return "답변:\n" + "\n\n".join(outputs) + "\n\n근거:\n- 선택된 에이전트들의 독립 답변을 종합했습니다."


def _unique_worker_outputs(system_prompt: str) -> list[str]:
    outputs = []
    seen = set()
    for section in system_prompt.split("## ")[1:]:
        section_lines = section.splitlines()
        agent_name = section_lines[0].strip() if section_lines else "Agent"
        content_lines = []
        for line in section_lines[1:]:
            if line.startswith("Tool evidence:"):
                break
            content_lines.append(line)
        text = "\n".join(content_lines).strip()
        seen_key = f"{agent_name}:{text}"
        if not text or seen_key in seen:
            continue
        outputs.append(f"### {agent_name}\n{text}")
        seen.add(seen_key)
    return outputs


def _format_answer_with_evidence(expression: str, result: str) -> str:
    result = _clean_number(result)
    steps = _calculation_steps(expression, result)
    return "답변: " + result + "입니다.\n\n근거:\n" + "\n".join(f"- {step}" for step in steps)


def _calculation_steps(expression: str, result: str) -> list[str]:
    expression = expression.strip()
    multiply_then_add = re.fullmatch(
        r"\(?\s*(-?\d+(?:\.\d+)?)\s*\)?\s*\*\s*\(?\s*(-?\d+(?:\.\d+)?)\s*\)?\s*\+\s*(-?\d+(?:\.\d+)?)",
        expression,
    )
    if multiply_then_add:
        left, right, addend = multiply_then_add.groups()
        product = float(left) * float(right)
        return [
            f"{_clean_number(left)} * {_clean_number(right)} = {_clean_number(product)}",
            f"{_clean_number(product)} + {_clean_number(addend)} = {result}",
        ]
    plus = re.fullmatch(r"\(?\s*(-?\d+(?:\.\d+)?)\s*\)?\s*\+\s*(-?\d+(?:\.\d+)?)", expression)
    if plus:
        left, right = plus.groups()
        return [f"{_clean_number(left)} + {_clean_number(right)} = {result}"]
    return [f"{expression} = {result}"]


def _clean_number(value: str | float) -> str:
    number = float(value)
    if int(number) == number:
        return str(int(number))
    return str(number)


def _normalize(value: str) -> str:
    return re.sub(r"(?<=\d)[xX](?=\d)", "*", value.lower())


def _contains_any(text: str, keywords: tuple[str, ...]) -> bool:
    return any(keyword in text for keyword in keywords)


CALCULATION_TOOL_MARKERS = (
    "계산",
    "검산",
    "calculator",
    "calculate",
    "calculation",
    "arithmetic",
    "산식",
    "수식",
)
CHECKLIST_TOOL_MARKERS = ("체크리스트", "checklist")
CHECKLIST_REQUEST_KEYWORDS = (
    "체크리스트",
    "checklist",
    "점검 항목",
    "검토 항목",
    "확인 항목",
    "todo",
)
TABLE_MARKDOWN_TOOL_MARKERS = (
    "마크다운",
    "markdown",
    "table",
    "표 변환",
    "표로",
    "테이블",
)
TABLE_MARKDOWN_REQUEST_KEYWORDS = (
    "마크다운",
    "markdown",
    "표로",
    "테이블",
    "table",
    "정리표",
    "문서로",
)
TEXT_STATS_TOOL_MARKERS = (
    "length",
    "글자",
    "단어",
    "통계",
    "word count",
    "text stats",
)
TEXT_STATS_REQUEST_KEYWORDS = (
    "길이",
    "글자 수",
    "글자수",
    "단어 수",
    "단어수",
    "줄 수",
    "줄수",
    "통계",
    "length",
    "word count",
    "characters",
)
DOCUMENT_TOOL_KEYWORDS = (
    "문서",
    "근거",
    "검색",
    "찾아",
    "찾아서",
    "인용",
    "출처",
    "정책",
    "규정",
    "자료",
    "reference",
    "cite",
    "search",
    "rag",
    "grep",
)


ALL_PERSPECTIVE_KEYWORDS = (
    "관점별",
    "서로 다른 관점",
    "각각",
    "모든",
    "전체",
    "전부",
    "비교",
    "종합",
)

SEQUENTIAL_KEYWORDS = (
    "순서",
    "순차",
    "먼저",
    "다음",
    "이후",
    "바탕으로",
    "기반으로",
    "단계별",
)

CORRECTION_KEYWORDS = (
    "아니지",
    "아니야",
    "틀렸",
    "정정",
    "다시 봐",
    "그게 아니라",
    "not right",
    "wrong",
)

ARITHMETIC_REQUEST_KEYWORDS = (
    "계산",
    "검산",
    "산식",
    "수식",
    "더하기",
    "빼기",
    "곱하기",
    "나누기",
    "합계",
    "calculator",
    "calculate",
    "arithmetic",
)

ROLE_KEYWORDS = {
    "계산": ("계산", "검산", "calculator", "산식"),
    "산식": ("계산", "검산", "calculator", "산식"),
    "숫자": ("계산", "검산", "calculator", "산식"),
    "더하기": ("계산", "검산", "calculator", "산식"),
    "곱하기": ("계산", "검산", "calculator", "산식"),
    "마크다운": ("마크다운", "markdown", "문서", "표", "체크리스트"),
    "markdown": ("마크다운", "markdown", "문서", "표", "체크리스트"),
    "문서": ("마크다운", "markdown", "문서", "회의록"),
    "표": ("마크다운", "markdown", "표"),
    "체크리스트": ("체크리스트", "checklist", "코드 리뷰", "마크다운"),
    "제품": ("제품", "product", "기획", "요구사항"),
    "기획": ("제품", "product", "기획", "요구사항"),
    "요구사항": ("제품", "product", "기획", "요구사항"),
    "코드": ("코드", "code", "리뷰", "버그", "테스트"),
    "버그": ("코드", "code", "리뷰", "버그", "테스트"),
    "테스트": ("코드", "code", "리뷰", "버그", "테스트"),
    "회의": ("회의", "회의록", "meeting", "액션아이템", "결정사항"),
    "회의록": ("회의", "회의록", "meeting", "액션아이템", "결정사항"),
    "액션아이템": ("회의", "회의록", "meeting", "액션아이템", "결정사항"),
    "리스크": ("리스크", "risk", "위험", "코드", "제품"),
    "위험": ("리스크", "risk", "위험", "코드", "제품"),
}
