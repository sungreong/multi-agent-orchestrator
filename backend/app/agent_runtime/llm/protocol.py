from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Protocol


class LLMClient(Protocol):
    async def generate(self, *, system_prompt: str, user_input: str, agent_name: str) -> str:
        """Generate a prompt-only answer."""

    async def generate_stream(
        self, *, system_prompt: str, user_input: str, agent_name: str
    ) -> AsyncIterator[str]:
        """Generate answer chunks for live SSE streaming."""
