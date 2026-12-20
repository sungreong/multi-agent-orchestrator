from __future__ import annotations

import base64
import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.config import get_settings
from app.core.database import get_session
from app.core.errors import ApiError
from app.models.user import User

bearer = HTTPBearer(auto_error=False)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def create_access_token(user: User, expires_minutes: int = 60 * 24) -> str:
    settings = get_settings()
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": user.id,
        "email": user.email,
        "role": user.role,
        "exp": int((datetime.now(UTC) + timedelta(minutes=expires_minutes)).timestamp()),
    }
    signing_input = f"{_b64(json.dumps(header).encode())}.{_b64(json.dumps(payload).encode())}"
    signature = hmac.new(settings.jwt_secret.encode(), signing_input.encode(), hashlib.sha256).digest()
    return f"{signing_input}.{_b64(signature)}"


def decode_access_token(token: str) -> dict:
    settings = get_settings()
    try:
        header_payload, signature = token.rsplit(".", 1)
        expected = hmac.new(
            settings.jwt_secret.encode(), header_payload.encode(), hashlib.sha256
        ).digest()
        if not hmac.compare_digest(_b64(expected), signature):
            raise ValueError("bad signature")
        payload = json.loads(_unb64(header_payload.split(".", 1)[1]))
        if int(payload["exp"]) < int(datetime.now(UTC).timestamp()):
            raise ValueError("expired token")
        return payload
    except Exception as exc:
        raise ApiError("invalid_token", "Invalid access token", status.HTTP_401_UNAUTHORIZED) from exc


async def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> User:
    if credentials is None:
        raise ApiError("not_authenticated", "Authentication required", status.HTTP_401_UNAUTHORIZED)
    payload = decode_access_token(credentials.credentials)
    user = await session.get(User, payload["sub"])
    if user is None:
        raise ApiError("user_not_found", "Authenticated user was not found", status.HTTP_401_UNAUTHORIZED)
    if user.status != "active":
        raise ApiError("user_inactive", "User account is inactive", status.HTTP_403_FORBIDDEN)
    return user


OPERATION_ROLES = frozenset({"operator", "admin"})


async def require_operator(user: Annotated[User, Depends(get_current_user)]) -> User:
    if user.role not in OPERATION_ROLES:
        raise ApiError("forbidden", "Operator role required", status.HTTP_403_FORBIDDEN)
    return user


async def require_admin(user: Annotated[User, Depends(get_current_user)]) -> User:
    if user.role != "admin":
        raise ApiError("forbidden", "Admin role required", status.HTTP_403_FORBIDDEN)
    return user


async def require_internal_token(
    x_internal_token: Annotated[str | None, Header(alias="X-Internal-Token")] = None,
) -> None:
    if x_internal_token != get_settings().internal_service_token:
        raise ApiError("forbidden", "Invalid internal service token", status.HTTP_403_FORBIDDEN)


def get_request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")
