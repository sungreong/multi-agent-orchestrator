from __future__ import annotations

import json
from typing import Any

import pytest

from app.agent_runtime.graph import build_runtime_graph
from app.services.tool_runner import ScriptToolRunner


MULTI_PARAM_SCRIPT = """
from langchain.tools import tool

@tool("linear_total", description="Calculate a total from a, b, operation, and scale.")
def linear_total(a: int, b: int, operation: str = "add", scale: int = 1) -> dict:
    if operation == "multiply":
        result = a * b * scale
    elif operation == "subtract":
        result = (a - b) * scale
    else:
        result = (a + b) * scale
    return {
        "a": a,
        "b": b,
        "operation": operation,
        "scale": scale,
        "result": result,
    }
""".strip()


MULTI_PARAM_SCHEMA = {
    "type": "object",
    "properties": {
        "a": {"type": "integer", "description": "First number."},
        "b": {"type": "integer", "description": "Second number."},
        "operation": {
            "type": "string",
            "enum": ["add", "subtract", "multiply"],
            "default": "add",
        },
        "scale": {"type": "integer", "default": 1},
    },
    "required": ["a", "b"],
}


@pytest.mark.asyncio
async def test_script_runner_executes_structured_tool_with_multiple_parameters() -> None:
    result = await ScriptToolRunner().run(
        script_code=MULTI_PARAM_SCRIPT,
        payload={"a": 12, "b": 5, "operation": "add", "scale": 3},
        timeout_seconds=3,
        max_output_chars=4000,
        execution_backend="local",
    )

    assert result["ok"] is True
    assert result["execution_backend"] == "local"
    assert result["result"] == {
        "a": 12,
        "b": 5,
        "operation": "add",
        "scale": 3,
        "result": 51,
    }


@pytest.mark.asyncio
async def test_agent_loop_maps_schema_args_into_structured_tool_payload() -> None:
    result = await _run_agent_loop_tool_call(runtime_settings={"agent_loop_mode": "all"})
    worker_result = result["worker_results"][0]
    tool_result = worker_result["tool_results"][0]

    assert worker_result["execution_engine"] == "langchain_agent"
    assert tool_result["ok"] is True
    assert tool_result["input"] == {"a": 12, "b": 5, "operation": "add", "scale": 3}
    assert tool_result["result"] == {
        "a": 12,
        "b": 5,
        "operation": "add",
        "scale": 3,
        "result": 51,
    }


@pytest.mark.asyncio
async def test_agent_loop_sends_structured_args_to_opensandbox_backend(monkeypatch) -> None:
    async def fake_sandbox_run(
        self,
        *,
        body: str,
        timeout_seconds: int,
        max_output_chars: int,
        config,
    ) -> dict[str, Any]:
        envelope = json.loads(body)
        return {
            "ok": True,
            "result": {
                "payload": envelope["payload"],
                "entrypoint": envelope["entrypoint"],
                "timeout_seconds": timeout_seconds,
                "max_output_chars": max_output_chars,
            },
            "error": "",
            "elapsed_ms": 4,
            "execution_backend": "opensandbox",
            "runtime_metadata": {
                "backend": "opensandbox",
                "image": config.image,
                "network_policy": config.network_policy,
            },
        }

    monkeypatch.setattr("app.services.tool_runner.OpenSandboxBackend.run", fake_sandbox_run)

    result = await _run_agent_loop_tool_call(
        runtime_settings={
            "agent_loop_mode": "all",
            "tool_execution_backend": "opensandbox",
            "opensandbox_tool_image": "test-tool-runtime:py312",
            "opensandbox_network_policy": "deny_all",
        }
    )
    tool_result = result["worker_results"][0]["tool_results"][0]

    assert tool_result["ok"] is True
    assert tool_result["execution_backend"] == "opensandbox"
    assert tool_result["runtime_metadata"]["backend"] == "opensandbox"
    assert tool_result["runtime_metadata"]["image"] == "test-tool-runtime:py312"
    assert tool_result["result"]["payload"]["a"] == 12
    assert tool_result["result"]["payload"]["b"] == 5
    assert tool_result["result"]["payload"]["operation"] == "add"
    assert tool_result["result"]["payload"]["scale"] == 3
    assert tool_result["result"]["entrypoint"]["mode"] == "structured_kwargs"


async def _run_agent_loop_tool_call(*, runtime_settings: dict[str, Any]) -> dict[str, Any]:
    settings = {
        "agent_loop_recursion_limit": 8,
        "agent_loop_max_tool_calls": 5,
        "tool_execution_backend": "local",
        **runtime_settings,
    }
    return await build_runtime_graph().ainvoke(
        {
            "run_id": "run-multi-param-tool",
            "user_id": "user-1",
            "input_message": "계산 도구로 a=12, b=5, scale=3 값을 add 연산으로 계산해줘",
            "runtime_settings": settings,
            "execution_mode": "all_selected_multi_agent",
            "selected_agent_versions": [
                {
                    "agent_id": "agent-1",
                    "version_id": "version-1",
                    "name": "다중 파라미터 계산 에이전트",
                    "short_description": "계산 도구를 호출합니다.",
                    "long_description": "LangChain schema 기반 tool calling을 사용합니다.",
                    "system_prompt": "Use calculation tools when the user asks for calculation.",
                    "prompt_assets": [],
                    "model_provider": "fake",
                    "model_name": "fake",
                    "temperature": 0.2,
                    "max_output_tokens": 800,
                    "tools": [
                        {
                            "id": "tool-linear-total",
                            "name": "linear_total",
                            "description": "Calculate a total from a, b, operation, and scale.",
                            "script_code": MULTI_PARAM_SCRIPT,
                            "input_schema_json": MULTI_PARAM_SCHEMA,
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
