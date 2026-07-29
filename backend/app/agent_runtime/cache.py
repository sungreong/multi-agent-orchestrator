from __future__ import annotations

import hashlib
import json
from time import monotonic
from typing import Any


class RuntimeExactCache:
    def __init__(self, default_ttl_seconds: int = 300) -> None:
        self.default_ttl_seconds = default_ttl_seconds
        self._items: dict[str, tuple[float, Any]] = {}

    def get(self, key: str) -> Any | None:
        item = self._items.get(key)
        if item is None:
            return None
        expires_at, value = item
        if expires_at <= monotonic():
            self._items.pop(key, None)
            return None
        return value

    def set(self, key: str, value: Any, *, ttl_seconds: int | None = None) -> None:
        ttl = ttl_seconds if ttl_seconds is not None else self.default_ttl_seconds
        self._items[key] = (monotonic() + ttl, value)

    def clear(self) -> None:
        self._items.clear()


_CACHE = RuntimeExactCache()


def get_runtime_exact_cache() -> RuntimeExactCache:
    return _CACHE


def clear_runtime_exact_cache() -> None:
    _CACHE.clear()


def exact_cache_key(namespace: str, payload: Any) -> str:
    serialized = json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str)
    digest = hashlib.sha256(serialized.encode("utf-8")).hexdigest()
    return f"{namespace}:{digest}"
