from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.errors import ApiError
from app.models.user import User
from app.schemas.auth import PasswordResetRead, UserCreate, UserDeactivate, UserUpdate
from app.services.audit_service import write_audit

VALID_ROLES = {"user", "operator", "admin"}


def normalize_email(email: str) -> str:
    return email.strip().lower()


class UserService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list_users(self, role: str | None = None, status_value: str | None = None) -> list[User]:
        stmt = select(User).order_by(User.created_at.desc())
        if role:
            stmt = stmt.where(User.role == role)
        if status_value:
            stmt = stmt.where(User.status == status_value)
        return list((await self.session.scalars(stmt)).all())

    async def get_user(self, user_id: str) -> User:
        user = await self.session.get(User, user_id)
        if user is None:
            raise ApiError("not_found", "User not found", status.HTTP_404_NOT_FOUND)
        return user

    async def create_user(self, actor: User, payload: UserCreate, request_id: str) -> User:
        email = normalize_email(payload.email)
        self._validate_role(payload.role)
        existing = await self.session.scalar(select(User).where(func.lower(User.email) == email))
        if existing is not None:
            raise ApiError("duplicate_user", "User email is already registered")
        user = User(
            email=email,
            display_name=payload.display_name,
            role=payload.role,
            status="active",
            auth_provider="mock",
            department=payload.department,
            created_by_user_id=actor.id,
            updated_by_user_id=actor.id,
        )
        self.session.add(user)
        await self.session.flush()
        await write_audit(
            self.session,
            actor_user_id=actor.id,
            action="user.created",
            entity_type="user",
            entity_id=user.id,
            request_id=request_id,
            metadata={"email": user.email, "role": user.role},
        )
        await self.session.commit()
        return user

    async def update_user(self, actor: User, user_id: str, payload: UserUpdate, request_id: str) -> User:
        user = await self.get_user(user_id)
        updates = payload.model_dump(exclude_unset=True)
        before = self._snapshot(user)
        if "role" in updates and updates["role"] is not None:
            self._validate_role(updates["role"])
            if user.role == "admin" and updates["role"] != "admin":
                await self._ensure_not_last_active_admin(user)
            user.role = updates["role"]
        if "display_name" in updates and updates["display_name"] is not None:
            user.display_name = updates["display_name"]
        if "department" in updates:
            user.department = updates["department"]
        user.updated_by_user_id = actor.id
        await self._audit_change(actor, user, "user.updated", before, request_id)
        await self.session.commit()
        return user

    async def deactivate_user(
        self, actor: User, user_id: str, payload: UserDeactivate, request_id: str
    ) -> User:
        if actor.id == user_id:
            raise ApiError("invalid_state", "Admins cannot deactivate their own account")
        user = await self.get_user(user_id)
        before = self._snapshot(user)
        if user.role == "admin":
            await self._ensure_not_last_active_admin(user)
        user.status = "inactive"
        user.deactivated_at = datetime.now(UTC)
        user.deactivated_by_user_id = actor.id
        user.deactivation_reason = payload.reason
        user.updated_by_user_id = actor.id
        await self._audit_change(actor, user, "user.deactivated", before, request_id)
        await self.session.commit()
        return user

    async def reactivate_user(self, actor: User, user_id: str, request_id: str) -> User:
        user = await self.get_user(user_id)
        before = self._snapshot(user)
        user.status = "active"
        user.deactivated_at = None
        user.deactivated_by_user_id = None
        user.deactivation_reason = ""
        user.updated_by_user_id = actor.id
        await self._audit_change(actor, user, "user.reactivated", before, request_id)
        await self.session.commit()
        return user

    async def request_password_reset(self, actor: User, user_id: str, request_id: str) -> PasswordResetRead:
        user = await self.get_user(user_id)
        await write_audit(
            self.session,
            actor_user_id=actor.id,
            action="user.password_reset_requested",
            entity_type="user",
            entity_id=user.id,
            request_id=request_id,
            metadata={"email": user.email, "auth_provider": user.auth_provider},
        )
        await self.session.commit()
        return PasswordResetRead(
            user_id=user.id,
            message="Password reset was recorded. Real password auth is not enabled yet.",
        )

    def _validate_role(self, role: str) -> None:
        if role not in VALID_ROLES:
            raise ApiError("invalid_role", "Role must be user, operator or admin")

    async def _ensure_not_last_active_admin(self, user: User) -> None:
        active_admins = await self.session.scalar(
            select(func.count()).select_from(User).where(User.role == "admin", User.status == "active")
        )
        if user.role == "admin" and user.status == "active" and active_admins <= 1:
            raise ApiError("last_admin", "The last active admin cannot be changed")

    def _snapshot(self, user: User) -> dict:
        return {
            "display_name": user.display_name,
            "role": user.role,
            "status": user.status,
            "department": user.department,
        }

    async def _audit_change(self, actor: User, user: User, action: str, before: dict, request_id: str) -> None:
        after = self._snapshot(user)
        await write_audit(
            self.session,
            actor_user_id=actor.id,
            action=action,
            entity_type="user",
            entity_id=user.id,
            request_id=request_id,
            metadata={"before": before, "after": after},
        )
