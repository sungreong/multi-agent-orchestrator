"""Per-run cumulative output token / estimated output USD budget.

The active budget lives in a ContextVar, so asyncio tasks spawned inside
``run_budget`` (parallel workers, retries, synthesizer) share one counter while
other runs and code outside the context manager are unaffected.
"""

from __future__ import annotations

import math
import threading
from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any

_CURRENT_BUDGET: ContextVar[RunBudget | None] = ContextVar("run_output_budget", default=None)


class BudgetExceeded(RuntimeError):
    """Raised when a model call would start or continue past the run budget."""


def estimate_output_tokens(text: str) -> float:
    """Conservative provider-independent estimate: ASCII ~4 chars/token, others ~1 char/token."""
    if not text:
        return 0.0
    ascii_chars = sum(1 for char in text if ord(char) < 128)
    return ascii_chars / 4 + (len(text) - ascii_chars)


def _positive_number(value: Any, key: str, *, integer: bool = False) -> int | float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{key} must be a number or None")  # noqa: TRY004 - invalid runtime option
    if integer and int(value) != value:
        raise ValueError(f"{key} must be an integer")
    if not math.isfinite(value) or value <= 0:
        raise ValueError(f"{key} must be greater than 0")
    return int(value) if integer else float(value)


class RunBudget:
    def __init__(self, settings: dict | None = None) -> None:
        settings = settings or {}
        self.run_max_output_tokens = _positive_number(
            settings.get("run_max_output_tokens"), "run_max_output_tokens", integer=True
        )
        self.output_usd_per_million = _positive_number(
            settings.get("output_usd_per_million"), "output_usd_per_million"
        )
        self.max_output_usd = _positive_number(settings.get("max_output_usd"), "max_output_usd")
        if self.max_output_usd is not None and self.output_usd_per_million is None:
            raise ValueError("max_output_usd requires output_usd_per_million")
        limits = []
        if self.run_max_output_tokens is not None:
            limits.append(self.run_max_output_tokens)
        if self.max_output_usd is not None and self.output_usd_per_million is not None:
            limits.append(math.floor(self.max_output_usd * 1_000_000 / self.output_usd_per_million))
        self.token_limit: int | None = min(limits) if limits else None
        self._units = 0.0
        self._calls = 0
        self._lock = threading.Lock()

    @property
    def output_tokens(self) -> int:
        return math.ceil(self._units)

    @property
    def exhausted(self) -> bool:
        return self.token_limit is not None and self.output_tokens >= self.token_limit

    def remaining_tokens(self) -> int | None:
        if self.token_limit is None:
            return None
        return max(0, self.token_limit - self.output_tokens)

    def start_call(self) -> None:
        with self._lock:
            if self.exhausted:
                raise BudgetExceeded(self._message())
            self._calls += 1

    def add_text(self, text: str) -> float:
        """Count streamed text; raise once the cumulative total passes the limit."""
        units = estimate_output_tokens(text)
        with self._lock:
            self._units += units
            if self.token_limit is not None and self.output_tokens > self.token_limit:
                raise BudgetExceeded(self._message())
        return units

    def reconcile(self, call_units: float, reported_tokens: int | None) -> None:
        """Raise this call's count to the provider-reported output tokens (never lower it)."""
        if not isinstance(reported_tokens, int) or reported_tokens <= call_units:
            return
        with self._lock:
            self._units += reported_tokens - call_units

    def estimated_output_usd(self) -> float | None:
        if self.output_usd_per_million is None:
            return None
        return round(self.output_tokens * self.output_usd_per_million / 1_000_000, 8)

    def _message(self) -> str:
        return (
            f"run output budget exhausted: output_tokens={self.output_tokens}, "
            f"limit={self.token_limit}"
        )

    def summary(self) -> dict[str, Any]:
        return {
            "output_tokens": self.output_tokens,
            "estimated_output_usd": self.estimated_output_usd(),
            "max_output_tokens": self.token_limit,
            "exhausted": self.exhausted,
            "run_max_output_tokens": self.run_max_output_tokens,
            "max_output_usd": self.max_output_usd,
            "output_usd_per_million": self.output_usd_per_million,
            "calls": self._calls,
        }


def get_current_budget() -> RunBudget | None:
    return _CURRENT_BUDGET.get()


@contextmanager
def run_budget(settings: dict | None = None) -> Iterator[RunBudget]:
    budget = RunBudget(settings)
    token = _CURRENT_BUDGET.set(budget)
    try:
        yield budget
    finally:
        try:
            _CURRENT_BUDGET.reset(token)
        except ValueError:  # reset from a different Context (e.g. async generator teardown)
            _CURRENT_BUDGET.set(None)


class BudgetedLLMClient:
    """Counts streamed output of every call against the budget captured at creation."""

    def __init__(self, inner: Any, budget: RunBudget) -> None:
        self._inner = inner
        self._budget = budget

    async def generate(self, *, system_prompt: str, user_input: str, agent_name: str) -> str:
        chunks = [
            chunk
            async for chunk in self.generate_stream(
                system_prompt=system_prompt, user_input=user_input, agent_name=agent_name
            )
        ]
        return "".join(chunks)

    async def generate_stream(
        self, *, system_prompt: str, user_input: str, agent_name: str
    ) -> AsyncIterator[str]:
        budget = self._budget
        budget.start_call()
        remaining = budget.remaining_tokens()
        current_cap = getattr(self._inner, "max_output_tokens", None)
        if remaining is not None and isinstance(current_cap, int):
            self._inner.max_output_tokens = max(1, min(current_cap, remaining))
        call_units = 0.0
        try:
            async for chunk in self._inner.generate_stream(
                system_prompt=system_prompt, user_input=user_input, agent_name=agent_name
            ):
                call_units += budget.add_text(chunk)
                yield chunk
        finally:
            budget.reconcile(call_units, getattr(self._inner, "last_output_tokens", None))


def wrap_llm_client(client: Any) -> Any:
    budget = get_current_budget()
    if budget is None:
        return client
    return BudgetedLLMClient(client, budget)


def agent_loop_callbacks():
    budget = get_current_budget()
    if budget is None:
        return []

    from langchain_core.callbacks import BaseCallbackHandler

    class CountOutput(BaseCallbackHandler):
        raise_error = True
        run_inline = True

        def on_chat_model_start(self, serialized, messages, **kwargs):
            budget.start_call()

        def on_llm_end(self, response, **kwargs):
            for group in response.generations:
                for generation in group:
                    message = getattr(generation, "message", None)
                    usage = getattr(message, "usage_metadata", None) or {}
                    units = budget.add_text(generation.text or "")
                    budget.reconcile(units, usage.get("output_tokens"))
                    if budget.token_limit is not None and budget.output_tokens > budget.token_limit:
                        raise BudgetExceeded("output_budget_exceeded")

    return [CountOutput()]
