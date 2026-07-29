from __future__ import annotations

import httpx
import pytest

from app.agent_runtime.llm.anthropic import AnthropicLLMClient
from app.agent_runtime.llm.gemini import GeminiLLMClient
from app.agent_runtime.llm.openai import OpenAILLMClient


@pytest.mark.asyncio
async def test_openai_compatible_stream_parser_uses_chat_completions() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/chat/completions"
        assert request.headers["authorization"] == "Bearer test-key"
        return httpx.Response(
            200,
            content=(
                'data: {"choices":[{"delta":{"content":"안녕"}}]}\n\n'
                'data: {"choices":[{"delta":{"content":"하세요"}}]}\n\n'
                "data: [DONE]\n\n"
            ),
        )

    client = OpenAILLMClient(
        api_key="test-key",
        base_url="https://compatible.example/v1",
        model="provider-model",
        temperature=0.2,
        max_output_tokens=100,
        transport=httpx.MockTransport(handler),
    )

    chunks = [chunk async for chunk in client.generate_stream(system_prompt="sys", user_input="hi", agent_name="A")]

    assert "".join(chunks) == "안녕하세요"


@pytest.mark.asyncio
async def test_anthropic_stream_parser_reads_text_deltas() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/messages"
        assert request.headers["x-api-key"] == "anthropic-key"
        return httpx.Response(
            200,
            content=(
                'event: content_block_delta\n'
                'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"첫"}}\n\n'
                'event: content_block_delta\n'
                'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"째"}}\n\n'
                'event: message_stop\n'
                'data: {"type":"message_stop"}\n\n'
            ),
        )

    client = AnthropicLLMClient(
        api_key="anthropic-key",
        base_url="https://api.anthropic.com",
        model="claude-sonnet",
        temperature=0.2,
        max_output_tokens=100,
        anthropic_version="2023-06-01",
        transport=httpx.MockTransport(handler),
    )

    chunks = [chunk async for chunk in client.generate_stream(system_prompt="sys", user_input="hi", agent_name="A")]

    assert "".join(chunks) == "첫째"


@pytest.mark.asyncio
async def test_gemini_stream_parser_reads_candidate_parts() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1beta/models/gemini-test:streamGenerateContent"
        assert request.url.params["alt"] == "sse"
        assert request.url.params["key"] == "gemini-key"
        return httpx.Response(
            200,
            content=(
                'data: {"candidates":[{"content":{"parts":[{"text":"좋"}]}}]}\n\n'
                'data: {"candidates":[{"content":{"parts":[{"text":"아요"}]}}]}\n\n'
            ),
        )

    client = GeminiLLMClient(
        api_key="gemini-key",
        base_url="https://generativelanguage.googleapis.com/v1beta",
        model="models/gemini-test",
        temperature=0.2,
        max_output_tokens=100,
        transport=httpx.MockTransport(handler),
    )

    chunks = [chunk async for chunk in client.generate_stream(system_prompt="sys", user_input="hi", agent_name="A")]

    assert "".join(chunks) == "좋아요"
