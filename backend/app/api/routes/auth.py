from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.database import get_session
from app.core.errors import ApiError
from app.core.security import create_access_token, get_current_user, get_request_id
from app.models.user import User
from app.schemas.auth import AuthResponse, MockLoginRequest, SignupRequestCreate, SignupRequestRead, UserRead
from app.services.audit_service import write_audit
from app.services.signup_request_service import SignupRequestService

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/mock-login", response_model=AuthResponse)
async def mock_login(
    payload: MockLoginRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> AuthResponse:
    if payload.role not in {"user", "admin"}:
        raise ApiError("invalid_role", "Role must be user or admin")
    if payload.email:
        email = payload.email.strip().lower()
    else:
        email = "admin@example.com" if payload.role == "admin" else "user@example.com"
    user = await session.scalar(select(User).where(User.email == email))
    if user is None:
        raise ApiError("user_not_found", "Registered user was not found", status.HTTP_404_NOT_FOUND)
    if user.status != "active":
        raise ApiError("user_inactive", "User account is inactive", status.HTTP_403_FORBIDDEN)
    user.last_login_at = datetime.now(UTC)
    await write_audit(
        session,
        actor_user_id=user.id,
        action="auth.login",
        entity_type="user",
        entity_id=user.id,
        request_id=get_request_id(request),
        metadata={"role": user.role},
    )
    await session.commit()
    return AuthResponse(access_token=create_access_token(user), user=UserRead.model_validate(user))


@router.get("/me", response_model=UserRead)
async def me(user: User = Depends(get_current_user)) -> User:
    return user


@router.post("/signup-requests", response_model=SignupRequestRead)
async def create_signup_request(
    payload: SignupRequestCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> SignupRequestRead:
    return await SignupRequestService(session).create_request(payload, get_request_id(request))
