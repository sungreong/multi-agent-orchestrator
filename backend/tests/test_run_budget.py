import asyncio

import httpx
import pytest

from app.agent_runtime.budget import (
    BudgetedLLMClient,
    BudgetExceeded,
    RunBudget,
    get_current_budget,
    run_budget,
    wrap_llm_client,
)
from app.agent_runtime.llm.anthropic import AnthropicLLMClient
from app.agent_runtime.llm.factory import get_llm_client


class StubClient:
    def __init__(self, chunks, *, max_output_tokens=4096, reported=None):
        self.chunks = chunks
        self.max_output_tokens = max_output_tokens
        self.last_output_tokens = None
        self._reported = reported

    async def generate_stream(self, *, system_prompt, user_input, agent_name):
        for chunk in self.chunks:
            yield chunk
            await asyncio.sleep(0)
        self.last_output_tokens = self._reported


async def drain(client):
    return "".join(
        [c async for c in client.generate_stream(system_prompt="s", user_input="u", agent_name="a")]
    )


def test_no_limit_by_default_and_no_global_leak():
    assert get_current_budget() is None
    with run_budget({}) as budget:
        assert get_current_budget() is budget
        assert budget.summary()["max_output_tokens"] is None
        assert budget.summary()["exhausted"] is False
        assert budget.summary()["estimated_output_usd"] is None
    assert get_current_budget() is None
    assert wrap_llm_client(object()) is not None
    sentinel = object()
    assert wrap_llm_client(sentinel) is sentinel


@pytest.mark.parametrize(
    "settings",
    [
        {"run_max_output_tokens": 0},
        {"run_max_output_tokens": -1},
        {"run_max_output_tokens": 1.5},
        {"run_max_output_tokens": True},
        {"output_usd_per_million": -1.0},
        {"max_output_usd": 1.0},
    ],
)
def test_invalid_settings_rejected(settings):
    with pytest.raises(ValueError):
        RunBudget(settings)


async def test_cumulative_limit_across_calls_stops_stream():
    with run_budget({"run_max_output_tokens": 10}) as budget:
        first = BudgetedLLMClient(StubClient(["a" * 20]), budget)  # 5 tokens
        assert await drain(first) == "a" * 20
        assert budget.summary()["output_tokens"] == 5
        second = BudgetedLLMClient(StubClient(["b" * 16, "b" * 16]), budget)  # 4 + 4 > remaining 5
        with pytest.raises(BudgetExceeded):
            await drain(second)
        assert budget.summary()["exhausted"] is True
        with pytest.raises(BudgetExceeded):
            await drain(BudgetedLLMClient(StubClient(["x"]), budget))


async def test_remaining_caps_per_call_max_output_tokens():
    with run_budget({"run_max_output_tokens": 100}) as budget:
        await drain(BudgetedLLMClient(StubClient(["a" * 120]), budget))  # 30 tokens
        inner = StubClient(["a"], max_output_tokens=4096)
        await drain(BudgetedLLMClient(inner, budget))
        assert inner.max_output_tokens == 70


async def test_usd_estimate_and_usd_limit():
    with run_budget({"output_usd_per_million": 10.0, "max_output_usd": 0.0001}) as budget:
        assert budget.summary()["max_output_tokens"] == 10
        await drain(BudgetedLLMClient(StubClient(["a" * 20]), budget))
        assert budget.summary()["estimated_output_usd"] == pytest.approx(0.00005)
        with pytest.raises(BudgetExceeded):
            await drain(BudgetedLLMClient(StubClient(["a" * 40]), budget))


async def test_price_only_reports_usd_without_limit():
    with run_budget({"output_usd_per_million": 2.0}) as budget:
        await drain(BudgetedLLMClient(StubClient(["가" * 1000]), budget))
        summary = budget.summary()
        assert summary["output_tokens"] == 1000
        assert summary["estimated_output_usd"] == pytest.approx(0.002)
        assert summary["exhausted"] is False


async def test_reported_usage_reconciles_upward_only():
    with run_budget({}) as budget:
        await drain(BudgetedLLMClient(StubClient(["a" * 40], reported=50), budget))
        assert budget.summary()["output_tokens"] == 50
        await drain(BudgetedLLMClient(StubClient(["a" * 40], reported=1), budget))
        assert budget.summary()["output_tokens"] == 60


async def test_parallel_tasks_share_budget_and_generate_counts():
    with run_budget({"run_max_output_tokens": 1000}) as budget:

        async def worker():
            client = wrap_llm_client(StubClient(["a" * 40]))
            return await client.generate(system_prompt="s", user_input="u", agent_name="a")

        await asyncio.gather(worker(), worker(), worker())
        assert budget.summary()["output_tokens"] == 30
        assert budget.summary()["calls"] == 3


async def test_nested_and_sequential_runs_are_isolated():
    with run_budget({"run_max_output_tokens": 5}) as outer:
        with run_budget({}) as inner:
            assert get_current_budget() is inner
        assert get_current_budget() is outer
    with run_budget({}) as other:
        await drain(BudgetedLLMClient(StubClient(["a" * 400]), other))
        assert other.summary()["exhausted"] is False
    assert outer.summary()["output_tokens"] == 0


def test_factory_wraps_only_inside_budget():
    agent = {"model_provider": "fake"}
    outside = get_llm_client(agent)  # type: ignore[arg-type]
    assert not isinstance(outside, BudgetedLLMClient)
    with run_budget({}):
        assert isinstance(get_llm_client(agent), BudgetedLLMClient)  # type: ignore[arg-type]


async def test_anthropic_adapter_records_reported_usage():
    sse = (
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}\n\n'
        'data: {"type":"message_delta","delta":{},"usage":{"output_tokens":7}}\n\n'
    )

    def handler(request):
        return httpx.Response(200, content=sse.encode(), headers={"content-type": "text/event-stream"})

    client = AnthropicLLMClient(
        api_key="k",
        base_url="https://example.test",
        model="m",
        temperature=0,
        max_output_tokens=100,
        anthropic_version="v",
        transport=httpx.MockTransport(handler),
    )
    with run_budget({}) as budget:
        assert await drain(BudgetedLLMClient(client, budget)) == "hi"
        assert budget.summary()["output_tokens"] == 7


def test_agent_loop_reconciles_each_model_call():
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, LLMResult

    from app.agent_runtime.budget import agent_loop_callbacks

    with run_budget({"run_max_output_tokens": 4}) as budget:
        handler, = agent_loop_callbacks()
        handler.on_chat_model_start({}, [])
        message = AIMessage(content="ok", usage_metadata={"input_tokens": 1, "output_tokens": 4, "total_tokens": 5})
        handler.on_llm_end(LLMResult(generations=[[ChatGeneration(message=message)]]))
        assert budget.output_tokens == 4
        with pytest.raises(BudgetExceeded):
            handler.on_chat_model_start({}, [])
