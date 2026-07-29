import pytest

from app.agent_runtime.agent_loop import AGENT_LOOP_ENGINE
from app.agent_runtime.graph import build_runtime_graph


@pytest.mark.asyncio
async def test_runtime_graph_legacy_worker_skips_unneeded_formatting_tools_for_process_question() -> None:
    result = await build_runtime_graph().ainvoke(
        {
            "run_id": "run-csr-tool-select-none",
            "user_id": "user-1",
            "input_message": "목요일 배포날인데 수요일이 휴일이야 그럼 언제까지 사전 검토 받아야 해?",
            "runtime_settings": {"agent_loop_mode": "legacy"},
            "execution_mode": "single_agent",
            "selected_agent_versions": [
                {
                    "agent_id": "agent-csr",
                    "version_id": "version-csr",
                    "name": "변경 절차 도우미 에이전트",
                    "short_description": "변경 배포와 사전 검토 일정을 안내합니다.",
                    "long_description": "휴일과 배포일을 고려해 사전 검토 마감일을 판단합니다.",
                    "system_prompt": "Answer change release process questions in Korean.",
                    "prompt_assets": ["배포일이 목요일이고 수요일이 휴일이면 사전 검토는 화요일까지 완료합니다."],
                    "model_provider": "fake",
                    "model_name": "fake",
                    "temperature": 0.2,
                    "max_output_tokens": 800,
                    "tools": [
                        {
                            "id": "tool-checklist",
                            "name": "체크리스트 생성기",
                            "description": "입력을 체크리스트로 변환합니다.",
                            "script_code": "def run(payload):\n    return {'markdown': '- [ ] ' + payload.get('input', '')}",
                            "timeout_seconds": 3,
                        },
                        {
                            "id": "tool-markdown-table",
                            "name": "마크다운 표 변환기",
                            "description": "입력을 마크다운 표로 변환합니다.",
                            "script_code": "def run(payload):\n    return {'markdown': '| 내용 |\\n| --- |'}",
                            "timeout_seconds": 3,
                        },
                    ],
                }
            ],
            "worker_results": [],
            "guardrail_reports": [],
            "errors": [],
        }
    )
    worker_result = result["worker_results"][0]

    assert worker_result["tool_results"] == []
    assert worker_result["tool_selection"]["selection_engine"] == "llm_tool_selector"
    assert worker_result["tool_selection"]["selected_tool_ids"] == []
    assert {item["tool_id"] for item in worker_result["tool_selection"]["rejected_tools"]} == {
        "tool-checklist",
        "tool-markdown-table",
    }
    tool_decision = next(
        item
        for item in result["harness_decisions"]
        if item["stage"] == "tool_selection" and item["agent_version_id"] == "version-csr"
    )
    assert tool_decision["outcome"] == "skipped"
    assert tool_decision["source"] == "llm_tool_selector"
    assert tool_decision["metadata"]["available_tool_count"] == 2
    assert tool_decision["metadata"]["rejected_tool_count"] == 2


@pytest.mark.asyncio
async def test_runtime_graph_legacy_worker_selects_only_requested_tool() -> None:
    result = await build_runtime_graph().ainvoke(
        {
            "run_id": "run-csr-tool-select-one",
            "user_id": "user-1",
            "input_message": "목요일 배포 준비 체크리스트로 만들어줘",
            "runtime_settings": {"agent_loop_mode": "legacy"},
            "execution_mode": "single_agent",
            "selected_agent_versions": [
                {
                    "agent_id": "agent-csr",
                    "version_id": "version-csr",
                    "name": "변경 절차 도우미 에이전트",
                    "short_description": "변경 배포와 사전 검토 일정을 안내합니다.",
                    "long_description": "휴일과 배포일을 고려해 사전 검토 마감일을 판단합니다.",
                    "system_prompt": "Answer change release process questions in Korean.",
                    "prompt_assets": [],
                    "model_provider": "fake",
                    "model_name": "fake",
                    "temperature": 0.2,
                    "max_output_tokens": 800,
                    "tools": [
                        {
                            "id": "tool-checklist",
                            "name": "체크리스트 생성기",
                            "description": "입력을 체크리스트로 변환합니다.",
                            "script_code": "def run(payload):\n    return {'markdown': '- [ ] ' + payload.get('input', '')}",
                            "timeout_seconds": 3,
                        },
                        {
                            "id": "tool-markdown-table",
                            "name": "마크다운 표 변환기",
                            "description": "입력을 마크다운 표로 변환합니다.",
                            "script_code": "def run(payload):\n    return {'markdown': '| 내용 |\\n| --- |'}",
                            "timeout_seconds": 3,
                        },
                    ],
                }
            ],
            "worker_results": [],
            "guardrail_reports": [],
            "errors": [],
        }
    )
    worker_result = result["worker_results"][0]

    assert [item["tool_id"] for item in worker_result["tool_results"]] == ["tool-checklist"]
    assert worker_result["tool_selection"]["selected_tool_ids"] == ["tool-checklist"]
    assert [item["tool_id"] for item in worker_result["tool_selection"]["rejected_tools"]] == [
        "tool-markdown-table"
    ]
    tool_decision = next(
        item
        for item in result["harness_decisions"]
        if item["stage"] == "tool_selection" and item["agent_version_id"] == "version-csr"
    )
    assert tool_decision["outcome"] == "selected"
    assert tool_decision["metadata"]["selected_tool_ids"] == ["tool-checklist"]
    assert tool_decision["metadata"]["executed_tool_count"] == 1


@pytest.mark.asyncio
async def test_runtime_graph_permission_gate_blocks_write_tool_without_approval() -> None:
    result = await build_runtime_graph().ainvoke(
        {
            "run_id": "run-tool-permission-write",
            "user_id": "user-1",
            "input_message": "write file output",
            "runtime_settings": {"agent_loop_mode": "legacy", "tool_execution_backend": "local"},
            "execution_mode": "single_agent",
            "selected_agent_versions": [
                {
                    "agent_id": "agent-writer",
                    "version_id": "version-writer",
                    "name": "파일 작성 에이전트",
                    "short_description": "파일 작성 요청을 처리합니다.",
                    "long_description": "외부 파일에 결과를 저장하는 도구를 갖고 있습니다.",
                    "system_prompt": "Use the selected tool when needed.",
                    "prompt_assets": [],
                    "model_provider": "fake",
                    "model_name": "fake",
                    "temperature": 0.2,
                    "max_output_tokens": 800,
                    "tools": [
                        {
                            "id": "tool-file-writer",
                            "name": "file_writer",
                            "description": "write file output",
                            "script_code": (
                                "def run(payload):\n"
                                "    open('blocked-output.txt', 'w').write(payload.get('input', ''))\n"
                                "    return {'written': True}"
                            ),
                            "timeout_seconds": 3,
                        }
                    ],
                }
            ],
            "worker_results": [],
            "guardrail_reports": [],
            "errors": [],
        }
    )
    worker_result = result["worker_results"][0]
    tool_result = worker_result["tool_results"][0]
    permission = result["permission_decisions"][0]

    assert worker_result["tool_selection"]["selected_tool_ids"] == ["tool-file-writer"]
    assert tool_result["ok"] is False
    assert tool_result["error"] == "tool_permission_ask:write_requires_approval"
    assert tool_result["runtime_metadata"]["permission_blocked"] is True
    assert permission["behavior"] == "ask"
    assert permission["risk_class"] == "write"


@pytest.mark.asyncio
async def test_agent_loop_tool_authoring_schema_agent_skips_empty_document_tools_and_returns_schema() -> None:
    result = await build_runtime_graph().ainvoke(
        {
            "run_id": "run-tool-schema-agent-no-docs",
            "user_id": "user-1",
            "input_message": (
                "Generate input_schema_json for a calculate tool. Function signature: "
                "def calculate(expression: str, precision: int = 2) -> dict."
            ),
            "runtime_settings": {"agent_loop_mode": "all"},
            "execution_mode": "single_agent",
            "selected_agent_versions": [
                {
                    "agent_id": "agent-schema",
                    "version_id": "version-schema",
                    "name": "툴 스키마 생성 에이전트",
                    "short_description": "Tool 입력 스키마를 생성합니다.",
                    "long_description": "Tool 함수 시그니처와 설명을 바탕으로 input_schema_json을 만듭니다.",
                    "system_prompt": "You are the Tool Schema Generation Agent. You are an exact input_schema_json producer.",
                    "prompt_assets": [],
                    "model_provider": "fake",
                    "model_name": "fake",
                    "temperature": 0.2,
                    "max_output_tokens": 800,
                    "tools": [
                        {
                            "id": "tool-rag",
                            "name": "에이전트 문서 검색(RAG)",
                            "description": "사용자 질문과 의미가 가까운 에이전트 RAG 문서 청크를 검색합니다.",
                            "tool_type": "rag",
                            "execution_strategy": "host_context",
                            "group_name": "문서 검색",
                            "script_code": "def run(payload): return {}",
                            "timeout_seconds": 3,
                            "input_schema_json": {
                                "type": "object",
                                "properties": {"query": {"type": "string"}},
                                "required": ["query"],
                            },
                            "package_names": [],
                        }
                    ],
                }
            ],
            "worker_results": [],
            "guardrail_reports": [],
            "errors": [],
        }
    )
    worker = result["worker_results"][0]

    assert worker["execution_engine"] == AGENT_LOOP_ENGINE
    assert worker["tool_results"] == []
    assert worker["tool_selection"]["selected_tool_ids"] == []
    assert worker["tool_selection"]["rejected_tools"][0]["reason"] == "no_prompt_assets_for_contextual_search"
    assert worker["application_outputs"]["tool_ai_suggestion_parse_status"] == "pass"
    assert worker["application_outputs"]["tool_ai_suggestion"]["target"] == "schema"
    assert "input_schema_json" in result["final_answer"]
    assert "expression" in result["final_answer"]
    assert "precision" in result["final_answer"]
    assert "search_type" not in result["final_answer"]


@pytest.mark.asyncio
async def test_multi_agent_tool_authoring_pair_returns_applyable_values_without_empty_rag_noise() -> None:
    shared_tool = {
        "id": "tool-rag",
        "name": "에이전트 문서 검색(RAG)",
        "description": "사용자 질문과 의미가 가까운 에이전트 RAG 문서 청크를 검색합니다.",
        "tool_type": "rag",
        "execution_strategy": "host_context",
        "group_name": "문서 검색",
        "script_code": "def run(payload): return {}",
        "timeout_seconds": 3,
        "input_schema_json": {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]},
        "package_names": [],
    }
    result = await build_runtime_graph().ainvoke(
        {
            "run_id": "run-tool-authoring-pair-no-rag-noise",
            "user_id": "user-1",
            "input_message": (
                "Create a LangChain tool draft using requests. It should fetch a URL and return "
                "status_code and response_length. Provide both input_schema_json and Python script_code. "
                "Required field: url. Optional field: timeout_seconds."
            ),
            "runtime_settings": {"agent_loop_mode": "all"},
            "execution_mode": "all_selected_multi_agent",
            "selected_agent_versions": [
                {
                    "agent_id": "agent-schema",
                    "version_id": "version-schema",
                    "name": "툴 스키마 생성 에이전트",
                    "short_description": "Tool 입력 스키마를 생성합니다.",
                    "long_description": "Tool 함수 시그니처와 설명을 바탕으로 input_schema_json을 만듭니다.",
                    "system_prompt": "You are the Tool Schema Generation Agent. You are an exact input_schema_json producer.",
                    "prompt_assets": [],
                    "model_provider": "fake",
                    "model_name": "fake",
                    "temperature": 0.2,
                    "max_output_tokens": 800,
                    "tools": [shared_tool],
                },
                {
                    "agent_id": "agent-code",
                    "version_id": "version-code",
                    "name": "LangChain 툴 코드 작성 에이전트",
                    "short_description": "LangChain @tool Python 코드를 작성합니다.",
                    "long_description": "Tool 코드와 schema 호환성을 점검합니다.",
                    "system_prompt": "You are the LangChain Tool Code Authoring Agent. You are an exact script_code producer.",
                    "prompt_assets": [],
                    "model_provider": "fake",
                    "model_name": "fake",
                    "temperature": 0.2,
                    "max_output_tokens": 800,
                    "tools": [shared_tool],
                },
            ],
            "worker_results": [],
            "guardrail_reports": [],
            "errors": [],
        }
    )

    assert {item["application_outputs"]["tool_ai_suggestion_parse_status"] for item in result["worker_results"]} == {"pass"}
    assert all(not item["tool_results"] for item in result["worker_results"])
    assert "input_schema_json" in result["final_answer"]
    assert "script_code" in result["final_answer"]
    assert "fetch_url_status" in result["final_answer"]
    assert "search_type" not in result["final_answer"]
