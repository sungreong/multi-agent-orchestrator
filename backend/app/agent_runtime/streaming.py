from __future__ import annotations

import asyncio
import re
from collections.abc import Callable, Mapping
from contextvars import ContextVar
from typing import Any

from langgraph.config import get_stream_writer

# Nested LangChain graphs install a private writer, so preserve the parent chat stream.
chat_writer: ContextVar[Callable | None] = ContextVar("chat_writer", default=None)


def current_writer() -> Callable | None:
    try:
        return chat_writer.get() or get_stream_writer()
    except RuntimeError:
        return None


def emit_runtime_event(
    event: str,
    data: Mapping[str, Any] | None = None,
    *,
    state: Mapping[str, Any] | None = None,
    node: str | None = None,
) -> None:
    """Emit a LangGraph custom stream event when running under graph.astream()."""
    writer = current_writer()
    if writer is None:
        return

    payload = dict(data or {})
    if state and state.get("run_id") and not payload.get("run_id"):
        payload["run_id"] = state["run_id"]
    if node and not payload.get("node"):
        payload["node"] = node
    writer({"event": event, "data": payload})


def split_stream_tokens(text: str) -> list[str]:
    return re.findall(r"\S+\s*", text)


async def emit_text_stream(
    text: str,
    *,
    state: Mapping[str, Any],
    event: str = "token.delta",
    channel: str = "final",
    node: str | None = None,
    agent: Mapping[str, Any] | None = None,
) -> None:
    for token in split_stream_tokens(text):
        payload: dict[str, Any] = {"token": token, "channel": channel}
        if agent:
            payload["agent_id"] = agent.get("agent_id")
            payload["agent_version_id"] = agent.get("version_id")
            payload["agent_name"] = agent.get("name")
        emit_runtime_event(event, payload, state=state, node=node)
        await asyncio.sleep(0)
