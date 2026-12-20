from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.errors import ApiError
from app.models.signup_request import SignupRequest
from app.models.user import User
from app.schemas.auth import SignupRequestApprove, SignupRequestCreate, SignupRequestReject
from app.services.audit_service import write_audit
from app.services.user_service import VALID_ROLES, normalize_email

VALID_SIGNUP_STATUSES = {"pending", "approved", "rejected"}


class SignupRequestService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list_requests(self, status_value: str | None = None) -> list[SignupRequest]:
        if status_value:
            self._validate_status(status_value)
        stmt = select(SignupRequest).order_by(SignupRequest.created_at.desc())
        if status_value:
            stmt = stmt.where(SignupRequest.status == status_value)
        return list((await self.session.scalars(stmt)).all())

    async def get_request(self, request_id: str) -> SignupRequest:
        signup_request = await self.session.get(SignupRequest, request_id)
        if signup_request is None:
            raise ApiError("not_found", "Signup request not found", status.HTTP_404_NOT_FOUND)
        return signup_request

    async def create_request(self, payload: SignupRequestCreate, request_id: str) -> SignupRequest:
        email = normalize_email(payload.email)
        self._validate_email(email)
        existing_user = await self._find_user_by_email(email)
        if existing_user is not None and existing_user.status == "active":
            raise ApiError(
                "duplicate_user",
                "This email is already registered",
                status.HTTP_409_CONFLICT,
            )
        pending = await self.session.scalar(
            select(SignupRequest).where(
                func.lower(SignupRequest.email) == email,
                SignupRequest.status == "pending",
            )
        )
        if pending is not None:
            raise ApiError(
                "duplicate_signup_request",
                "A pending signup request already exists for this email",
                status.HTTP_409_CONFLICT,
            )

        display_name = payload.display_name.strip()
        self._validate_display_name(display_name)
        signup_request = SignupRequest(
            email=email,
            display_name=display_name,
            requested_role="user",
            status="pending",
            department=self._clean_optional(payload.department),
        )
        self.session.add(signup_request)
        await self.session.flush()
        await write_audit(
            self.session,
            actor_user_id=None,
            action="signup_request.created",
            entity_type="signup_request",
            entity_id=signup_request.id,
            request_id=request_id,
            metadata={"email": signup_request.email},
        )
        await self.session.commit()
        return signup_request

    async def approve(
        self,
        actor: User,
        request_id: str,
        payload: SignupRequestApprove,
        audit_request_id: str,
    ) -> SignupRequest:
        signup_request = await self.get_request(request_id)
        self._ensure_pending(signup_request)
        self._validate_role(payload.role)
        existing_user = await self._find_user_by_email(signup_request.email)
        if existing_user is not None and existing_user.status == "active":
            raise ApiError(
                "duplicate_user",
                "An active user already exists for this signup request",
                status.HTTP_409_CONFLICT,
            )

        display_name = (payload.display_name or signup_request.display_name).strip()
        self._validate_display_name(display_name)
        department = self._clean_optional(payload.department)
        if payload.department is None:
            department = signup_request.department

        if existing_user is None:
            user = User(
                email=signup_request.email,
                display_name=display_name,
                role=payload.role,
                status="active",
                auth_provider="mock",
                department=department,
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
                request_id=audit_request_id,
                metadata={
                    "email": user.email,
                    "role": user.role,
                    "signup_request_id": signup_request.id,
                },
            )
        else:
            before = self._user_snapshot(existing_user)
            existing_user.display_name = display_name
            existing_user.role = payload.role
            existing_user.status = "active"
            existing_user.department = department
            existing_user.deactivated_at = None
            existing_user.deactivated_by_user_id = None
            existing_user.deactivation_reason = ""
            existing_user.updated_by_user_id = actor.id
            await self.session.flush()
            await write_audit(
                self.session,
                actor_user_id=actor.id,
                action="user.reactivated",
                entity_type="user",
                entity_id=existing_user.id,
                request_id=audit_request_id,
                metadata={
                    "before": before,
                    "after": self._user_snapshot(existing_user),
                    "signup_request_id": signup_request.id,
                },
            )
            user = existing_user

        signup_request.status = "approved"
        signup_request.reviewed_by_user_id = actor.id
        signup_request.approved_user_id = user.id
        signup_request.review_comment = payload.comment
        signup_request.reviewed_at = datetime.now(UTC)
        await write_audit(
            self.session,
            actor_user_id=actor.id,
            action="signup_request.approved",
            entity_type="signup_request",
            entity_id=signup_request.id,
            request_id=audit_request_id,
            metadata={
                "email": signup_request.email,
                "approved_user_id": user.id,
                "role": user.role,
            },
        )
        await self.session.commit()
        return signup_request

    async def reject(
        self,
        actor: User,
        request_id: str,
        payload: SignupRequestReject,
        audit_request_id: str,
    ) -> SignupRequest:
        signup_request = await self.get_request(request_id)
        self._ensure_pending(signup_request)
        signup_request.status = "rejected"
        signup_request.reviewed_by_user_id = actor.id
        signup_request.review_comment = payload.comment
        signup_request.reviewed_at = datetime.now(UTC)
        await write_audit(
            self.session,
            actor_user_id=actor.id,
            action="signup_request.rejected",
            entity_type="signup_request",
            entity_id=signup_request.id,
            request_id=audit_request_id,
            metadata={"email": signup_request.email, "comment": payload.comment},
        )
        await self.session.commit()
        return signup_request

    async def _find_user_by_email(self, email: str) -> User | None:
        return await self.session.scalar(select(User).where(func.lower(User.email) == email))

    def _validate_email(self, email: str) -> None:
        local, separator, domain = email.partition("@")
        if not local or separator != "@" or "." not in domain or domain.startswith(".") or domain.endswith("."):
            raise ApiError("invalid_email", "Enter a valid email address")

    def _validate_display_name(self, display_name: str) -> None:
        if not display_name:
            raise ApiError("invalid_display_name", "Display name is required")

    def _validate_role(self, role: str) -> None:
        if role not in VALID_ROLES:
            raise ApiError("invalid_role", "Role must be user, operator or admin")

    def _validate_status(self, status_value: str) -> None:
        if status_value not in VALID_SIGNUP_STATUSES:
            raise ApiError("invalid_status", "Signup request status is invalid")

    def _ensure_pending(self, signup_request: SignupRequest) -> None:
        if signup_request.status != "pending":
            raise ApiError(
                "invalid_state",
                "Only pending signup requests can be reviewed",
                status.HTTP_409_CONFLICT,
            )

    def _clean_optional(self, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    def _user_snapshot(self, user: User) -> dict:
        return {
            "display_name": user.display_name,
            "role": user.role,
            "status": user.status,
            "department": user.department,
        }
