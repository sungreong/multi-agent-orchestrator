import pytest

from app.agent_runtime.graph import build_runtime_graph
from app.core.seed import CALCULATOR_SCRIPT


@pytest.mark.asyncio
async def test_runtime_graph_rewrites_korean_unit_expression_payload() -> None:
    result = await build_runtime_graph().ainvoke(
        {
            "run_id": "run-korean-unit-calc",
            "user_id": "user-1",
            "input_message": "백만 x 천만 x 1억 은 얼마인지 논리적인 계산",
            "execution_mode": "single_agent",
            "selected_agent_versions": [
                {
                    "agent_id": "agent-calc",
                    "version_id": "version-calc",
                    "name": "계산 검산 도우미",
                    "short_description": "숫자 계산과 산식을 검산합니다.",
                    "long_description": "계산기 도구를 사용합니다.",
                    "system_prompt": "Use calculator results.",
                    "prompt_assets": [],
                    "model_provider": "fake",
                    "model_name": "fake",
                    "temperature": 0.2,
                    "max_output_tokens": 800,
                    "tools": [
                        {
                            "id": "tool-calc",
                            "name": "내장 계산기",
                            "description": "Calculates arithmetic expressions.",
                            "script_code": CALCULATOR_SCRIPT,
                            "input_schema_json": {
                                "type": "object",
                                "properties": {"expression": {"type": "string"}},
                                "required": ["expression"],
                            },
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
    tool_result = result["worker_results"][0]["tool_results"][0]

    assert tool_result["ok"] is True
    assert tool_result["input"]["expression"] == "1000000 * 10000000 * 100000000"
    assert tool_result["result"] == {
        "expression": "1000000 * 10000000 * 100000000",
        "result": 1_000_000_000_000_000_000_000,
    }
