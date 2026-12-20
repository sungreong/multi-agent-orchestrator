from __future__ import annotations

import json
from collections.abc import AsyncIterator

import httpx


class AnthropicLLMClient:
    def __init__(
        self,
        *,
        api_key: str,
        base_url: str,
        model: str,
        temperature: float,
        max_output_tokens: int,
        anthropic_version: str,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.temperature = temperature
        self.max_output_tokens = max_output_tokens
        self.anthropic_version = anthropic_version
        self.transport = transport
        self.last_output_tokens: int | None = None  # provider-reported, when the stream includes usage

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
        if not self.api_key:
            raise RuntimeError("ANTHROPIC_API_KEY is required when provider=anthropic")

        payload = {
            "model": self.model,
            "max_tokens": self.max_output_tokens,
            "system": system_prompt,
            "messages": [{"role": "user", "content": user_input}],
            "temperature": self.temperature,
            "stream": True,
        }
        headers = {
            "x-api-key": self.api_key,
            "anthropic-version": self.anthropic_version,
            "content-type": "application/json",
        }
        async with httpx.AsyncClient(timeout=None, transport=self.transport) as client:
            async with client.stream("POST", self._messages_url(), json=payload, headers=headers) as response:
                response.raise_for_status()
                async for line in response.aiter_lines():
                    if not line.startswith("data: "):
                        continue
                    data = json.loads(line.removeprefix("data: ").strip())
                    if data.get("type") == "error":
                        raise RuntimeError(data.get("error", {}).get("message", "Anthropic stream error"))
                    usage = data.get("usage")
                    if isinstance(usage, dict) and isinstance(usage.get("output_tokens"), int):
                        self.last_output_tokens = usage["output_tokens"]
                    delta = data.get("delta", {})
                    if data.get("type") == "content_block_delta" and delta.get("type") == "text_delta":
                        text = delta.get("text")
                        if text:
                            yield text

    def _messages_url(self) -> str:
        if self.base_url.endswith("/v1"):
            return f"{self.base_url}/messages"
        return f"{self.base_url}/v1/messages"
