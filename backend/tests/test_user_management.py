from __future__ import annotations

import pytest
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select
from app.api.routes.auth import mock_login
from app.core.security import create_access_token, get_current_user
from app.models.audit import AuditLog
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCreate, AgentDraftUpdate
from app.schemas.auth import MockLoginRequest, UserCreate, UserDeactivate, UserUpdate
from app.schemas.tool import ToolCreate, ToolUpdate
from app.services.agent_service import AgentService
from app.services.tool_service import ToolService
from app.services.user_service import UserService


@pytest.mark.asyncio
async def test_admin_can_register_update_and_deactivate_users(session, scenario_users) -> None:
    _user, admin = scenario_users
    service = UserService(session)

    created = await service.create_user(
        admin,
        UserCreate(
            email="Managed.User@Example.com",
            display_name="Managed User",
            role="user",
            department="Ops",
        ),
        "req-user-create",
    )
    updated = await service.update_user(
        admin,
        created.id,
        UserUpdate(role="admin", department="Platform"),
        "req-user-update",
    )
    deactivated = await service.deactivate_user(
        admin,
        created.id,
        UserDeactivate(reason="Offboarding"),
        "req-user-deactivate",
    )
    deactivated_status = deactivated.status
    deactivation_reason = deactivated.deactivation_reason
    reactivated = await service.reactivate_user(admin, created.id, "req-user-reactivate")

    assert created.email == "managed.user@example.com"
    assert updated.role == "admin"
    assert updated.department == "Platform"
    assert deactivated_status == "inactive"
    assert deactivation_reason == "Offboarding"
    assert reactivated.status == "active"
    logs = list((await session.scalars(select(AuditLog))).all())
    assert any(row.action == "user.created" for row in logs)
    assert any(row.action == "user.deactivated" for row in logs)


@pytest.mark.asyncio
async def test_agent_tool_user_management_crud_lifecycle(session, scenario_users) -> None:
    user, admin = scenario_users
    users = UserService(session)
    tools = ToolService(session)
    agents = AgentService(session)
    repo = AgentRepository(session)

    managed_user = await users.create_user(
        admin,
        UserCreate(
            email="crud.user@example.com",
            display_name="CRUD User",
            role="user",
            department="Ops",
        ),
        "req-user-create",
    )
    fetched_user = await users.get_user(managed_user.id)
    updated_user = await users.update_user(
        admin,
        managed_user.id,
        UserUpdate(display_name="CRUD User Updated", department="Platform"),
        "req-user-update",
    )
    deleted_user = await users.deactivate_user(
        admin,
        managed_user.id,
        UserDeactivate(reason="Deleted by admin"),
        "req-user-delete",
    )

    tool = await tools.create_tool(
        admin,
        ToolCreate(
            name="CRUD Tool",
            description="Counts text length",
            script_code="def run(payload):\n    return {'length': len(payload.get('input', ''))}",
        ),
        "req-tool-create",
    )
    fetched_tool = await tools.get_tool(admin, tool.id)
    updated_tool = await tools.update_tool(
        admin,
        tool.id,
        ToolUpdate(name="CRUD Tool Updated", timeout_seconds=4),
        "req-tool-update",
    )
    deleted_tool = await tools.delete_tool(admin, tool.id, "req-tool-delete")
    active_tool = await tools.create_tool(
        admin,
        ToolCreate(
            name="Active CRUD Tool",
            script_code="def run(payload):\n    return {'ok': True}",
        ),
        "req-tool-active",
    )

    agent = await agents.create_agent(
        user,
        AgentCreate(
            name="CRUD Agent",
            short_description="crud",
            long_description="crud",
            system_prompt="You handle CRUD management checks.",
            tool_ids=[active_tool.id],
        ),
        "req-agent-create",
    )
    fetched_agent = await repo.get_agent(agent.id)
    updated_agent = await agents.update_draft(
        user,
        agent.id,
        AgentDraftUpdate(
            name="CRUD Agent Updated",
            short_description="updated",
            system_prompt="You handle updated CRUD management checks.",
            tool_ids=[],
        ),
        "req-agent-update",
    )
    archived_agent = await agents.archive_agent(user, agent.id, "req-agent-delete")

    assert fetched_user.id == managed_user.id
    assert updated_user.display_name == "CRUD User Updated"
    assert deleted_user.status == "inactive"
    assert managed_user.id in {item.id for item in await users.list_users(status_value="inactive")}
    assert fetched_tool.id == tool.id
    assert updated_tool.name == "CRUD Tool Updated"
    assert deleted_tool.status == "deleted"
    assert tool.id not in {item.id for item in await tools.list_tools()}
    assert fetched_agent is not None
    assert updated_agent.name == "CRUD Agent Updated"
    assert updated_agent.versions[0].tools == []
    assert archived_agent.status == "archived"
    assert agent.id not in {item.id for item in await repo.list_mine(user.id)}
    assert agent.id in {item.id for item in await repo.list_all(include_archived=True)}
    logs = list((await session.scalars(select(AuditLog))).all())
    tool_update_log = next(row for row in logs if row.action == "tool.updated")
    agent_update_log = next(row for row in logs if row.action == "agent.draft_updated")
    agent_archive_log = next(row for row in logs if row.action == "agent.archived")
    assert tool_update_log.metadata_json["before"]["name"] == "CRUD Tool"
    assert tool_update_log.metadata_json["after"]["name"] == "CRUD Tool Updated"
    assert tool_update_log.metadata_json["changed_fields"] == ["name", "timeout_seconds"]
    assert agent_update_log.metadata_json["before"]["name"] == "CRUD Agent"
    assert agent_update_log.metadata_json["after"]["name"] == "CRUD Agent Updated"
    assert "system_prompt" in agent_update_log.metadata_json["changed_fields"]
    assert agent_archive_log.metadata_json["before"]["status"] == "draft"
    assert agent_archive_log.metadata_json["after"]["status"] == "archived"
    assert any(row.action == "user.deactivated" for row in logs)


@pytest.mark.asyncio
async def test_inactive_user_cannot_login_or_use_existing_token(session, scenario_users) -> None:
    user, admin = scenario_users
    await UserService(session).deactivate_user(
        admin,
        user.id,
        UserDeactivate(reason="Access revoked"),
        "req-deactivate",
    )

    with pytest.raises(Exception, match="inactive"):
        await mock_login(MockLoginRequest(email=user.email), object(), session)

    token = create_access_token(user)
    credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
    with pytest.raises(Exception, match="inactive"):
        await get_current_user(credentials, session)


@pytest.mark.asyncio
async def test_last_active_admin_cannot_be_demoted_or_deactivated(session, scenario_users) -> None:
    _user, admin = scenario_users
    service = UserService(session)

    with pytest.raises(Exception, match="last active admin"):
        await service.update_user(admin, admin.id, UserUpdate(role="user"), "req-demote")
    with pytest.raises(Exception, match="own account"):
        await service.deactivate_user(admin, admin.id, UserDeactivate(reason="mistake"), "req-self-disable")
