from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.common import OrmModel


class MockLoginRequest(BaseModel):
    role: str = "user"
    email: str | None = None


class UserRead(OrmModel):
    id: str
    email: str
    display_name: str
    role: str
    status: str
    auth_provider: str
    department: str | None = None
    created_by_user_id: str | None = None
    updated_by_user_id: str | None = None
    last_login_at: datetime | None = None
    deactivated_at: datetime | None = None
    deactivated_by_user_id: str | None = None
    deactivation_reason: str = ""
    created_at: datetime
    updated_at: datetime


class UserCreate(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    display_name: str = Field(min_length=1, max_length=255)
    role: str = "user"
    department: str | None = Field(default=None, max_length=255)


class UserUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=255)
    role: str | None = None
    department: str | None = Field(default=None, max_length=255)


class UserDeactivate(BaseModel):
    reason: str = Field(default="", max_length=1000)


class PasswordResetRead(BaseModel):
    user_id: str
    message: str


class SignupRequestCreate(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    display_name: str = Field(min_length=1, max_length=255)
    department: str | None = Field(default=None, max_length=255)


class SignupRequestRead(OrmModel):
    id: str
    email: str
    display_name: str
    requested_role: str
    status: str
    department: str | None = None
    reviewed_by_user_id: str | None = None
    approved_user_id: str | None = None
    review_comment: str = ""
    created_at: datetime
    updated_at: datetime
    reviewed_at: datetime | None = None


class SignupRequestApprove(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=255)
    role: str = "user"
    department: str | None = Field(default=None, max_length=255)
    comment: str = Field(default="", max_length=1000)


class SignupRequestReject(BaseModel):
    comment: str = Field(default="", max_length=1000)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserRead
