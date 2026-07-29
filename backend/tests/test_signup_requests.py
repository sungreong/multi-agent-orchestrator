from __future__ import annotations

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.database import Base
from app.core.errors import ApiError
from app.models.audit import AuditLog
from app.models.user import User
from app.schemas.auth import SignupRequestApprove, SignupRequestCreate, SignupRequestReject, UserDeactivate
from app.services.signup_request_service import SignupRequestService
from app.services.user_service import UserService


@pytest.fixture()
async def session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as db:
        yield db
    await engine.dispose()


async def make_users(session):
    user = User(email="signup-user@example.com", display_name="Signup User", role="user")
    admin = User(email="signup-admin@example.com", display_name="Signup Admin", role="admin")
    session.add_all([user, admin])
    await session.commit()
    return user, admin


@pytest.mark.asyncio
async def test_signup_request_create_rejects_existing_active_and_duplicate_pending(session) -> None:
    user, _admin = await make_users(session)
    service = SignupRequestService(session)

    with pytest.raises(ApiError) as existing:
        await service.create_request(
            SignupRequestCreate(
                email=user.email,
                display_name="Existing User",
            ),
            "req-existing",
        )
    assert existing.value.code == "duplicate_user"

    created = await service.create_request(
        SignupRequestCreate(
            email="Pending.User@Example.com",
            display_name="Pending User",
            department="Product",
        ),
        "req-pending",
    )
    assert created.email == "pending.user@example.com"
    assert created.status == "pending"

    with pytest.raises(ApiError) as duplicate:
        await service.create_request(
            SignupRequestCreate(
                email="pending.user@example.com",
                display_name="Pending User Again",
            ),
            "req-duplicate",
        )
    assert duplicate.value.code == "duplicate_signup_request"


@pytest.mark.asyncio
async def test_admin_approves_signup_request_into_active_user(session) -> None:
    _user, admin = await make_users(session)
    service = SignupRequestService(session)
    signup_request = await service.create_request(
        SignupRequestCreate(
            email="new.member@example.com",
            display_name="New Member",
            department="Ops",
        ),
        "req-signup",
    )

    approved = await service.approve(
        admin,
        signup_request.id,
        SignupRequestApprove(role="admin", department="Platform", comment="Approved"),
        "req-approve",
    )

    created_user = await session.scalar(select(User).where(User.email == "new.member@example.com"))
    assert approved.status == "approved"
    assert approved.approved_user_id == created_user.id
    assert created_user.status == "active"
    assert created_user.role == "admin"
    assert created_user.department == "Platform"

    with pytest.raises(ApiError) as second_approval:
        await service.approve(admin, signup_request.id, SignupRequestApprove(), "req-approve-again")
    assert second_approval.value.code == "invalid_state"

    logs = list((await session.scalars(select(AuditLog))).all())
    assert any(row.action == "signup_request.created" for row in logs)
    assert any(row.action == "signup_request.approved" for row in logs)
    assert any(row.action == "user.created" for row in logs)


@pytest.mark.asyncio
async def test_admin_rejects_signup_request_and_blocks_later_approval(session) -> None:
    _user, admin = await make_users(session)
    service = SignupRequestService(session)
    signup_request = await service.create_request(
        SignupRequestCreate(email="reject.me@example.com", display_name="Reject Me"),
        "req-signup",
    )

    rejected = await service.reject(
        admin,
        signup_request.id,
        SignupRequestReject(comment="No access needed"),
        "req-reject",
    )

    assert rejected.status == "rejected"
    assert rejected.review_comment == "No access needed"
    assert await session.scalar(select(User).where(User.email == "reject.me@example.com")) is None
    with pytest.raises(ApiError) as later_approval:
        await service.approve(admin, signup_request.id, SignupRequestApprove(), "req-approve-rejected")
    assert later_approval.value.code == "invalid_state"


@pytest.mark.asyncio
async def test_password_reset_records_placeholder_audit_only(session) -> None:
    user, admin = await make_users(session)

    result = await UserService(session).request_password_reset(admin, user.id, "req-password-reset")

    assert result.user_id == user.id
    assert "not enabled" in result.message
    logs = list((await session.scalars(select(AuditLog))).all())
    reset_log = next(row for row in logs if row.action == "user.password_reset_requested")
    assert reset_log.entity_id == user.id
    assert reset_log.metadata_json["email"] == user.email


@pytest.mark.asyncio
async def test_inactive_user_signup_approval_reactivates_existing_user(session) -> None:
    user, admin = await make_users(session)
    await UserService(session).deactivate_user(
        admin,
        user.id,
        UserDeactivate(reason="Left"),
        "req-deactivate",
    )
    service = SignupRequestService(session)
    signup_request = await service.create_request(
        SignupRequestCreate(email=user.email, display_name="Returning User", department="Ops"),
        "req-return",
    )

    approved = await service.approve(
        admin,
        signup_request.id,
        SignupRequestApprove(role="user", department="Ops"),
        "req-return-approve",
    )

    refreshed = await session.get(User, user.id)
    assert approved.approved_user_id == user.id
    assert refreshed.status == "active"
    assert refreshed.display_name == "Returning User"
