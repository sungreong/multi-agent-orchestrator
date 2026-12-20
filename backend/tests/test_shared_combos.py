from __future__ import annotations

import pytest

from app.core.errors import ApiError
from app.models.agent import Agent, AgentVersion
from app.models.shared_combo import SharedCombo  # noqa: F401  (create_all 에 테이블 등록)
from app.models.user import User
from app.schemas.shared_combo import SharedComboCreate, SharedComboShare
from app.services.shared_combo_service import SharedComboService


async def make_user(session, email: str, department: str | None = None, **extra) -> User:
    user = User(email=email, display_name=email.split("@")[0], role="user", department=department, **extra)
    session.add(user)
    await session.commit()
    return user


async def make_agent(session, owner: User, name: str, *, published: bool) -> AgentVersion:
    agent = Agent(
        owner_user_id=owner.id,
        name=name,
        visibility="official" if published else "private",
        status="published" if published else "draft",
    )
    session.add(agent)
    await session.flush()
    version = AgentVersion(
        agent_id=agent.id, lifecycle_status="published" if published else "draft"
    )
    session.add(version)
    await session.flush()
    if published:
        agent.current_published_version_id = version.id
    await session.commit()
    return version


def names(combo) -> list[str | None]:
    return [item.name for item in combo.items]


@pytest.mark.asyncio
async def test_personal_combo_visible_only_to_owner_and_drafts_allowed(session, scenario_users) -> None:
    owner, _admin = scenario_users
    other = await make_user(session, "other@example.com")
    official = await make_agent(session, owner, "공식", published=True)
    draft = await make_agent(session, owner, "내 초안", published=False)

    created = await SharedComboService(session).create(
        owner, SharedComboCreate(name="내 조합", version_ids=[official.id, draft.id])
    )

    assert created.scope == "personal"
    assert names(created) == ["공식", "내 초안"]
    assert await SharedComboService(session).list_for_user(other) == []


@pytest.mark.asyncio
async def test_cannot_include_agents_the_user_cannot_run(session, scenario_users) -> None:
    owner, _admin = scenario_users
    other = await make_user(session, "other@example.com")
    private = await make_agent(session, other, "남의 초안", published=False)

    with pytest.raises(ApiError) as error:
        await SharedComboService(session).create(
            owner, SharedComboCreate(name="불가", version_ids=[private.id])
        )
    assert error.value.code == "agent_unavailable"


@pytest.mark.asyncio
async def test_team_share_by_email_and_revoke(session, scenario_users) -> None:
    owner, _admin = scenario_users
    friend = await make_user(session, "Friend@Example.com")
    official = await make_agent(session, owner, "공식", published=True)
    service = SharedComboService(session)
    created = await service.create(
        owner,
        SharedComboCreate(
            name="팀", version_ids=[official.id], share=SharedComboShare(recipient_emails=["friend@example.com"])
        ),
    )

    assert created.scope == "team"
    assert [r.email for r in created.recipients] == ["Friend@Example.com"]
    received = await service.list_for_user(friend)
    assert len(received) == 1
    assert not received[0].is_owner and received[0].recipients == []

    revoked = await service.update_share(owner, created.id, SharedComboShare())
    assert revoked.scope == "personal"
    assert await service.list_for_user(friend) == []


@pytest.mark.asyncio
async def test_team_share_rejects_private_agents_and_unknown_emails(session, scenario_users) -> None:
    owner, _admin = scenario_users
    await make_user(session, "gone@example.com", status="inactive")
    official = await make_agent(session, owner, "공식", published=True)
    draft = await make_agent(session, owner, "초안", published=False)
    service = SharedComboService(session)

    with pytest.raises(ApiError) as private_error:
        await service.create(
            owner,
            SharedComboCreate(
                name="초안공유",
                version_ids=[draft.id],
                share=SharedComboShare(recipient_emails=[owner.email.replace("scenario-user", "x")]),
            ),
        )
    assert private_error.value.code == "recipient_not_found"

    combo = await service.create(owner, SharedComboCreate(name="초안", version_ids=[draft.id]))
    friend = await make_user(session, "friend@example.com")
    with pytest.raises(ApiError) as error:
        await service.update_share(owner, combo.id, SharedComboShare(recipient_emails=[friend.email]))
    assert error.value.code == "private_agent"

    with pytest.raises(ApiError) as inactive:
        await service.create(
            owner,
            SharedComboCreate(
                name="비활성",
                version_ids=[official.id],
                share=SharedComboShare(recipient_emails=["gone@example.com"]),
            ),
        )
    assert inactive.value.code == "recipient_not_found"


@pytest.mark.asyncio
async def test_department_share_requires_department_and_matches_members(session, scenario_users) -> None:
    owner, _admin = scenario_users
    official = await make_agent(session, owner, "공식", published=True)
    service = SharedComboService(session)
    with pytest.raises(ApiError) as error:
        await service.create(
            owner,
            SharedComboCreate(name="부서", version_ids=[official.id], share=SharedComboShare(share_department=True)),
        )
    assert error.value.code == "department_unavailable"

    owner.department = "Platform Team"
    await session.commit()
    member = await make_user(session, "member@example.com", department="  platform   team ")
    outsider = await make_user(session, "outsider@example.com", department="Sales")
    created = await service.create(
        owner,
        SharedComboCreate(name="부서", version_ids=[official.id], share=SharedComboShare(share_department=True)),
    )

    assert created.shared_with_department == "platform team"
    assert len(await service.list_for_user(member)) == 1
    assert await service.list_for_user(outsider) == []
    with pytest.raises(ApiError) as leave_error:
        await service.leave(member, created.id)
    assert leave_error.value.code == "department_share"


@pytest.mark.asyncio
async def test_updated_unavailable_and_disabled_owner_handling(session, scenario_users) -> None:
    owner, _admin = scenario_users
    friend = await make_user(session, "friend@example.com")
    old = await make_agent(session, owner, "공식", published=True)
    gone = await make_agent(session, owner, "사라질 에이전트", published=True)
    service = SharedComboService(session)
    created = await service.create(
        owner,
        SharedComboCreate(
            name="변경",
            version_ids=[old.id, gone.id],
            share=SharedComboShare(recipient_emails=[friend.email]),
        ),
    )

    # old 는 새 게시 버전으로 교체, gone 은 게시 중단(archived)
    agent = await session.get(Agent, old.agent_id)
    old.lifecycle_status = "archived"
    new_version = AgentVersion(agent_id=agent.id, version_number=2, lifecycle_status="published")
    session.add(new_version)
    await session.flush()
    agent.current_published_version_id = new_version.id
    gone_agent = await session.get(Agent, gone.agent_id)
    gone_agent.status = "archived"
    gone_agent.visibility = "private"
    await session.commit()

    received = (await service.list_for_user(friend))[0]
    assert [item.status for item in received.items] == ["updated", "unavailable"]
    assert received.items[0].version_id == new_version.id
    assert received.items[1].name is None and received.items[1].agent_id is None  # 비공개 정보 비노출
    assert received.available_count == 1
    owner_view = next(c for c in await service.list_for_user(owner) if c.id == created.id)
    assert owner_view.items[1].name == "사라질 에이전트"

    owner.status = "inactive"
    await session.commit()
    assert await service.list_for_user(friend) == []


@pytest.mark.asyncio
async def test_delete_and_leave_permissions(session, scenario_users) -> None:
    owner, _admin = scenario_users
    friend = await make_user(session, "friend@example.com")
    stranger = await make_user(session, "stranger@example.com")
    official = await make_agent(session, owner, "공식", published=True)
    service = SharedComboService(session)
    created = await service.create(
        owner,
        SharedComboCreate(
            name="공유", version_ids=[official.id], share=SharedComboShare(recipient_emails=[friend.email])
        ),
    )

    for actor in (friend, stranger):
        with pytest.raises(ApiError) as error:
            await service.delete(actor, created.id)
        assert error.value.status_code == 404
    with pytest.raises(ApiError):
        await service.leave(stranger, created.id)

    await service.leave(friend, created.id)
    assert await service.list_for_user(friend) == []
    assert (await service.list_for_user(owner))[0].scope == "personal"

    await service.delete(owner, created.id)
    assert await service.list_for_user(owner) == []


@pytest.mark.asyncio
async def test_combo_list_batches_versions(session, scenario_users, monkeypatch):
    from unittest.mock import AsyncMock

    owner, _ = scenario_users
    service = SharedComboService(session)
    for name in ("one", "two", "three"):
        version = await make_agent(session, owner, name, published=True)
        await service.create(owner, SharedComboCreate(name=name, version_ids=[version.id]))
    load = AsyncMock(wraps=service._load_versions)
    monkeypatch.setattr(service, "_load_versions", load)
    combos = await service.list_for_user(owner)
    assert all(names(combo) == [combo.name] for combo in combos)
    assert len(combos) == 3
    load.assert_awaited_once()
