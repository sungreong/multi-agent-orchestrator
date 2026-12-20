from __future__ import annotations

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.database import Base
from app.models.user import User


@pytest.fixture(autouse=True)
def local_tool_backend_for_unit_tests(monkeypatch):
    monkeypatch.setenv("TOOL_EXECUTION_BACKEND", "local")
    monkeypatch.setenv("TOOL_TEST_EXECUTION_BACKEND", "local")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture()
async def session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as db:
        yield db
    await engine.dispose()


@pytest.fixture()
async def scenario_users(session):
    user = User(email="scenario-user@example.com", display_name="Scenario User", role="user")
    admin = User(email="scenario-admin@example.com", display_name="Scenario Admin", role="admin")
    session.add_all([user, admin])
    await session.commit()
    return user, admin
