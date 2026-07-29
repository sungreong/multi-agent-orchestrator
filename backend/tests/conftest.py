from __future__ import annotations

import pytest

from app.core.config import get_settings


@pytest.fixture(autouse=True)
def local_tool_backend_for_unit_tests(monkeypatch):
    monkeypatch.setenv("TOOL_EXECUTION_BACKEND", "local")
    monkeypatch.setenv("TOOL_TEST_EXECUTION_BACKEND", "local")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
