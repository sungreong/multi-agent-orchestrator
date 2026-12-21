from __future__ import annotations

import json
from collections.abc import AsyncIterator

import httpx


class GeminiLLMClient:
    def __init__(
        self,
        *,
        api_key: str,
        base_url: str,
        model: str,
        temperature: float,
        max_output_tokens: int,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.temperature = temperature
        self.max_output_tokens = max_output_tokens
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
            raise RuntimeError("GEMINI_API_KEY is required when provider=gemini")

        payload = {
            "contents": [{"role": "user", "parts": [{"text": user_input}]}],
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "generationConfig": {
                "temperature": self.temperature,
                "maxOutputTokens": self.max_output_tokens,
            },
        }
        async with httpx.AsyncClient(timeout=None, transport=self.transport) as client:
            async with client.stream("POST", self._stream_url(), json=payload) as response:
                response.raise_for_status()
                async for line in response.aiter_lines():
                    if not line.startswith("data: "):
                        continue
                    data = json.loads(line.removeprefix("data: ").strip())
                    usage = data.get("usageMetadata")
                    if isinstance(usage, dict) and isinstance(usage.get("candidatesTokenCount"), int):
                        thoughts = usage.get("thoughtsTokenCount")
                        self.last_output_tokens = usage["candidatesTokenCount"] + (
                            thoughts if isinstance(thoughts, int) else 0
                        )
                    for candidate in data.get("candidates", []):
                        for part in candidate.get("content", {}).get("parts", []):
                            text = part.get("text")
                            if text:
                                yield text

    def _stream_url(self) -> str:
        model = self.model.removeprefix("models/")
        return f"{self.base_url}/models/{model}:streamGenerateContent?alt=sse&key={self.api_key}"
