from __future__ import annotations

import pytest

from app.agent_runtime.agent_io import execute_agent_tool
from app.agent_runtime.cache import clear_runtime_exact_cache
from app.services.builtin_tools import RAG_TOOL_TYPE


class DummySession:
    async def __aenter__(self):
        return object()

    async def __aexit__(self, exc_type, exc, traceback):
        return False


@pytest.mark.asyncio
async def test_contextual_tool_exact_cache_reuses_successful_result(monkeypatch) -> None:
    clear_runtime_exact_cache()
    calls = {"count": 0}

    async def fake_run_contextual_tool(_session, **_kwargs):
        calls["count"] += 1
        return {
            "ok": True,
            "result": {"matches": [{"content": "cached evidence"}]},
            "error": "",
            "elapsed_ms": 7,
        }

    monkeypatch.setattr("app.agent_runtime.agent_io.AsyncSessionLocal", lambda: DummySession())
    monkeypatch.setattr("app.agent_runtime.agent_io.run_contextual_tool", fake_run_contextual_tool)

    agent = {
        "agent_id": "agent-1",
        "version_id": "version-1",
        "name": "문서 에이전트",
        "system_prompt": "Use docs.",
        "prompt_assets": [],
        "model_provider": "fake",
        "model_name": "fake",
        "temperature": 0.2,
        "max_output_tokens": 800,
        "tools": [],
    }
    tool = {
        "id": "tool-rag",
        "name": "문서 검색",
        "description": "Search docs.",
        "tool_type": RAG_TOOL_TYPE,
        "script_code": "",
        "timeout_seconds": 3,
        "input_schema_json": {"query": "사용자 질문", "k": 4},
    }
    payload = {"query": "환불 정책", "k": 4}

    first = await execute_agent_tool(
        agent,
        tool,
        input_message="환불 정책",
        payload=payload,
        state={"run_id": "run-cache"},
        node="worker",
    )
    second = await execute_agent_tool(
        agent,
        tool,
        input_message="환불 정책",
        payload=payload,
        state={"run_id": "run-cache"},
        node="worker",
    )

    assert calls["count"] == 1
    assert first["cache_hit"] is False
    assert second["cache_hit"] is True
    assert second["result"] == {"matches": [{"content": "cached evidence"}]}
