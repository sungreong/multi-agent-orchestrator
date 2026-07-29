from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.core.errors import ApiError
from app.core.seed import seed_defaults
from app.models.user import User
from app.schemas.help_guide import HelpGuideUpdate
from app.services.help_guide_service import HelpGuideService


@pytest.fixture()
async def session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as db:
        yield db
    await engine.dispose()


@pytest.mark.asyncio
async def test_seeded_help_guides_are_admin_editable_and_public_active_only(session) -> None:
    await seed_defaults(session)
    seeded = next(guide for guide in await HelpGuideService(session).list_guides() if guide.guide_key == "studio.agent.name")
    description_guide = next(
        guide for guide in await HelpGuideService(session).list_guides() if guide.guide_key == "studio.agent.description"
    )

    assert "멀티에이전트 플래너" in description_guide.body

    service = HelpGuideService(session)
    admin_user = await session.get(User, seeded.updated_by_user_id)
    saved = await service.update_guide(
        admin_user,
        "studio.agent.name",
        HelpGuideUpdate(
            title="좋은 에이전트 이름",
            body="Hub에서 바로 이해되는 업무명과 역할을 함께 적습니다.",
            examples_json=["정책 질의응답 에이전트"],
            status="active",
        ),
        "req-help",
    )

    active_guides = await service.list_guides(active_only=True)

    assert saved.title == "좋은 에이전트 이름"
    assert saved.examples_json == ["정책 질의응답 에이전트"]
    assert any(guide.guide_key == "studio.agent.name" and guide.title == saved.title for guide in active_guides)

    await service.update_guide(
        admin_user,
        "studio.agent.name",
        HelpGuideUpdate(status="inactive"),
        "req-help-inactive",
    )

    active_keys = {guide.guide_key for guide in await service.list_guides(active_only=True)}
    assert "studio.agent.name" not in active_keys


@pytest.mark.asyncio
async def test_help_guide_update_requires_existing_stable_key(session) -> None:
    await seed_defaults(session)
    service = HelpGuideService(session)
    admin = await session.scalar(select(User).where(User.role == "admin"))

    with pytest.raises(ApiError) as missing:
        await service.update_guide(admin, "studio.unknown.field", HelpGuideUpdate(title="Missing"), "req-missing")

    assert missing.value.code == "not_found"
