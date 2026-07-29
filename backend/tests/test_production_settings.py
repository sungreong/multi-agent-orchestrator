from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_production_settings_reject_default_secrets() -> None:
    with pytest.raises(ValidationError, match="JWT_SECRET, INTERNAL_SERVICE_TOKEN, DATABASE_URL"):
        Settings(environment="production")


def test_production_settings_accept_non_default_secrets() -> None:
    settings = Settings(
        environment="production",
        jwt_secret="a-production-jwt-secret",
        internal_service_token="a-production-internal-token",
        database_url="postgresql+asyncpg://app:password@postgres:5432/app",
    )

    assert settings.environment == "production"
