from __future__ import annotations

import asyncio
import ipaddress
import re
import time
from typing import Any
from urllib.parse import urlparse

from app.agent_runtime.llm.factory import get_llm_client
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.config import get_settings
from app.core.errors import ApiError
from app.models.agent import AgentVersion
from app.models.model_profile import ModelProfile
from app.models.user import User
from app.schemas.model_profile import ModelProfileCreate, ModelProfileTestRequest, ModelProfileUpdate
from app.services.audit_service import write_audit

PROVIDER_ALIASES = {
    "fake": "fake",
    "gpt": "openai",
    "openai": "openai",
    "anthropic": "anthropic",
    "claude": "anthropic",
    "gemini": "gemini",
    "google": "gemini",
    "openai-compatible": "openai-compatible",
    "openai_compatible": "openai-compatible",
    "compatible": "openai-compatible",
    "vllm": "vllm",
}
VALID_PROVIDERS = set(PROVIDER_ALIASES.values())
VALID_MODEL_TYPES = {"chat", "embedding"}
KEY_ENV_PATTERN = re.compile(r"^[A-Z][A-Z0-9_]{1,99}$")
BLOCKED_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "::1"}


class ModelProfileService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def list_profiles(self, *, include_deleted: bool = False) -> list[ModelProfile]:
        stmt = select(ModelProfile).order_by(
            ModelProfile.model_type.asc(),
            ModelProfile.is_active.desc(),
            ModelProfile.updated_at.desc(),
        )
        if not include_deleted:
            stmt = stmt.where(ModelProfile.status != "deleted")
        return list((await self.session.scalars(stmt)).all())

    async def get_profile(self, admin: User, profile_id: str) -> ModelProfile:
        self._require_admin(admin)
        return await self._get_profile(profile_id)

    async def get_active_profile(self, model_type: str = "chat") -> ModelProfile | None:
        model_type = self._normalize_model_type(model_type)
        return await self.session.scalar(
            select(ModelProfile)
            .where(
                ModelProfile.model_type == model_type,
                ModelProfile.is_active.is_(True),
                ModelProfile.status == "active",
            )
            .order_by(ModelProfile.updated_at.desc())
        )

    async def list_selectable_profiles(self, model_type: str | None = "chat") -> list[ModelProfile]:
        stmt = (
            select(ModelProfile)
            .where(ModelProfile.status == "active")
            .order_by(
                ModelProfile.model_type.asc(),
                ModelProfile.provider.asc(),
                ModelProfile.is_active.desc(),
                ModelProfile.updated_at.desc(),
            )
        )
        if model_type is not None:
            stmt = stmt.where(ModelProfile.model_type == self._normalize_model_type(model_type))
        return list((await self.session.scalars(stmt)).all())

    async def create_profile(
        self,
        admin: User,
        payload: ModelProfileCreate,
        request_id: str,
    ) -> ModelProfile:
        self._require_admin(admin)
        values = payload.model_dump()
        values["model_type"] = self._normalize_model_type(values.get("model_type", "chat"))
        values["provider"] = self._normalize_provider(values["provider"])
        self._validate_values(values)
        activate_after_create = bool(values.pop("is_active", False))
        profile = ModelProfile(
            **values,
            is_active=False,
            created_by_user_id=admin.id,
            updated_by_user_id=admin.id,
        )
        self.session.add(profile)
        await self.session.flush()
        if activate_after_create:
            await self._activate(profile)
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="model_profile.created",
            entity_type="model_profile",
            entity_id=profile.id,
            request_id=request_id,
            metadata={"after": self.snapshot(profile)},
        )
        await self.session.commit()
        return profile

    async def update_profile(
        self,
        admin: User,
        profile_id: str,
        payload: ModelProfileUpdate,
        request_id: str,
    ) -> ModelProfile:
        self._require_admin(admin)
        profile = await self._get_profile(profile_id)
        before = self.snapshot(profile)
        updates = payload.model_dump(exclude_unset=True)
        if "model_type" in updates:
            updates["model_type"] = self._normalize_model_type(updates["model_type"])
        if "provider" in updates:
            updates["provider"] = self._normalize_provider(updates["provider"])
        validation_values = {**before, **updates}
        if "api_key_value" not in updates:
            validation_values["api_key_value"] = profile.api_key_value
        self._validate_values(validation_values)
        for field, value in updates.items():
            setattr(profile, field, value)
        if updates.get("status") == "inactive":
            profile.is_active = False
        profile.updated_by_user_id = admin.id
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="model_profile.updated",
            entity_type="model_profile",
            entity_id=profile.id,
            request_id=request_id,
            metadata={
                "before": before,
                "after": self.snapshot(profile),
                "changed_fields": sorted(updates.keys()),
            },
        )
        await self.session.commit()
        return profile

    async def activate_profile(self, admin: User, profile_id: str, request_id: str) -> ModelProfile:
        self._require_admin(admin)
        profile = await self._get_profile(profile_id)
        if profile.status != "active":
            raise ApiError("inactive_model_profile", "Only active model profiles can be activated")
        before = self.snapshot(profile)
        await self._activate(profile)
        profile.updated_by_user_id = admin.id
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="model_profile.activated",
            entity_type="model_profile",
            entity_id=profile.id,
            request_id=request_id,
            metadata={"before": before, "after": self.snapshot(profile)},
        )
        await self.session.commit()
        return profile

    async def delete_profile(self, admin: User, profile_id: str, request_id: str) -> ModelProfile:
        self._require_admin(admin)
        profile = await self._get_profile(profile_id)
        before = self.snapshot(profile)
        profile.status = "deleted"
        profile.is_active = False
        profile.updated_by_user_id = admin.id
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="model_profile.deleted",
            entity_type="model_profile",
            entity_id=profile.id,
            request_id=request_id,
            metadata={"before": before, "after": self.snapshot(profile)},
        )
        await self.session.commit()
        return profile

    async def test_profile(self, admin: User, payload: ModelProfileTestRequest) -> dict[str, Any]:
        self._require_admin(admin)
        started = time.perf_counter()
        values = payload.model_dump()
        profile_id = values.pop("profile_id", None)
        input_message = values.pop("input_message")
        existing = await self._get_profile(profile_id) if profile_id else None
        values["model_type"] = self._normalize_model_type(values.get("model_type", "chat"))
        values["provider"] = self._normalize_provider(values["provider"])
        if existing and not values.get("api_key_value"):
            values["api_key_value"] = existing.api_key_value
        self._validate_values(values)
        credential_source = self._credential_source(values)
        if values["model_type"] != "chat":
            return {
                "ok": True,
                "model_type": values["model_type"],
                "provider": values["provider"],
                "model_name": values["model_name"],
                "credential_source": credential_source,
                "elapsed_ms": self._elapsed_ms(started),
                "output": "Embedding 프로필은 저장 전 설정 검증까지 완료했습니다. 실제 임베딩 호출은 문서 인덱싱 단계에서 확인됩니다.",
                "error": "",
            }
        runtime_agent = self._runtime_agent_for_test(values, profile_id)
        try:
            output = await asyncio.wait_for(
                get_llm_client(runtime_agent).generate(
                    system_prompt="You are a model connectivity test. Reply briefly in Korean.",
                    user_input=input_message,
                    agent_name="모델 연결 테스트",
                ),
                timeout=30,
            )
            return {
                "ok": True,
                "model_type": values["model_type"],
                "provider": values["provider"],
                "model_name": values["model_name"],
                "credential_source": credential_source,
                "elapsed_ms": self._elapsed_ms(started),
                "output": output,
                "error": "",
            }
        except Exception as exc:  # noqa: BLE001 - return connection failure details to the admin UI.
            return {
                "ok": False,
                "model_type": values["model_type"],
                "provider": values["provider"],
                "model_name": values["model_name"],
                "credential_source": credential_source,
                "elapsed_ms": self._elapsed_ms(started),
                "output": "",
                "error": str(exc) or exc.__class__.__name__,
            }

    @staticmethod
    def effective_config(version: AgentVersion, profile: ModelProfile | None) -> dict[str, Any]:
        declared = {
            "declared_model_provider": version.model_provider,
            "declared_model_name": version.model_name,
            "declared_temperature": version.temperature,
            "declared_max_output_tokens": version.max_output_tokens,
        }
        if profile is None:
            return {
                **declared,
                "effective_model_provider": version.model_provider,
                "effective_model_name": version.model_name,
                "effective_temperature": version.temperature,
                "effective_max_output_tokens": version.max_output_tokens,
                "runtime_model_profile_id": None,
                "runtime_model_profile_name": None,
                "effective_api_key_value": "",
                "model_override_applied": False,
                "model_override_reason": "no_active_profile",
            }
        return {
            **declared,
            "effective_model_provider": profile.provider,
            "effective_model_name": profile.model_name,
            "effective_temperature": profile.temperature
            if profile.temperature is not None
            else version.temperature,
            "effective_max_output_tokens": profile.max_output_tokens
            if profile.max_output_tokens is not None
            else version.max_output_tokens,
            "effective_base_url": profile.base_url,
            "effective_api_key_env_name": profile.api_key_env_name,
            "effective_api_key_value": profile.api_key_value,
            "runtime_model_profile_id": profile.id,
            "runtime_model_profile_name": profile.name,
            "model_override_applied": True,
            "model_override_reason": "active_global_model_profile",
        }

    @staticmethod
    def snapshot(profile: ModelProfile) -> dict[str, Any]:
        return {
            "id": profile.id,
            "model_type": profile.model_type,
            "name": profile.name,
            "provider": profile.provider,
            "model_name": profile.model_name,
            "base_url": profile.base_url,
            "api_key_env_name": profile.api_key_env_name,
            "has_api_key": profile.has_api_key,
            "status": profile.status,
            "is_active": profile.is_active,
            "temperature": profile.temperature,
            "max_output_tokens": profile.max_output_tokens,
            "rag_chunk_chars": profile.rag_chunk_chars,
            "rag_chunk_overlap_chars": profile.rag_chunk_overlap_chars,
            "rag_top_k": profile.rag_top_k,
        }

    @staticmethod
    def _runtime_agent_for_test(values: dict[str, Any], profile_id: str | None) -> dict[str, Any]:
        return {
            "agent_id": "model-profile-test",
            "version_id": profile_id or "draft",
            "name": "모델 연결 테스트",
            "system_prompt": "",
            "prompt_assets": [],
            "model_provider": values["provider"],
            "model_name": values["model_name"],
            "temperature": values.get("temperature") if values.get("temperature") is not None else 0.2,
            "max_output_tokens": values.get("max_output_tokens") if values.get("max_output_tokens") is not None else 800,
            "effective_model_provider": values["provider"],
            "effective_model_name": values["model_name"],
            "effective_temperature": values.get("temperature"),
            "effective_max_output_tokens": values.get("max_output_tokens"),
            "effective_base_url": values.get("base_url") or "",
            "effective_api_key_env_name": values.get("api_key_env_name") or "",
            "effective_api_key_value": values.get("api_key_value") or "",
            "runtime_model_profile_id": profile_id,
            "runtime_model_profile_name": values.get("name"),
            "model_override_applied": True,
            "model_override_reason": "admin_model_profile_test",
            "tools": [],
        }

    @staticmethod
    def _credential_source(values: dict[str, Any]) -> str:
        if values.get("api_key_value"):
            return "직접 저장 키"
        if values.get("api_key_env_name"):
            return f"환경변수 {values['api_key_env_name']}"
        return "서버 기본값"

    @staticmethod
    def _elapsed_ms(started: float) -> int:
        return max(0, round((time.perf_counter() - started) * 1000))

    async def _activate(self, profile: ModelProfile) -> None:
        await self.session.execute(
            update(ModelProfile)
            .where(ModelProfile.model_type == profile.model_type)
            .values(is_active=False)
        )
        profile.is_active = True

    async def _get_profile(self, profile_id: str) -> ModelProfile:
        profile = await self.session.get(ModelProfile, profile_id)
        if profile is None or profile.status == "deleted":
            raise ApiError("not_found", "Model profile not found", status.HTTP_404_NOT_FOUND)
        return profile

    def _validate_values(self, values: dict[str, Any]) -> None:
        provider = self._normalize_provider(str(values.get("provider", "")))
        self._normalize_model_type(str(values.get("model_type", "chat")))
        self._validate_status(str(values.get("status", "active")))
        base_url = str(values.get("base_url") or "")
        api_key_env_name = str(values.get("api_key_env_name") or "")
        api_key_value = str(values.get("api_key_value") or "")
        if provider in {"openai-compatible", "vllm"} and not base_url:
            raise ApiError("invalid_model_profile", "OpenAI-compatible and vLLM profiles require base_url")
        chunk_chars = values.get("rag_chunk_chars")
        chunk_overlap = values.get("rag_chunk_overlap_chars")
        if chunk_chars is not None and chunk_overlap is not None and int(chunk_overlap) > int(chunk_chars) // 2:
            raise ApiError("invalid_model_profile", "RAG chunk overlap must be less than or equal to half of chunk size")
        if values.get("is_active") and values.get("status") != "active":
            raise ApiError("invalid_model_profile", "Only active model profiles can be activated")
        if provider != "fake" and api_key_env_name and not KEY_ENV_PATTERN.match(api_key_env_name):
            raise ApiError("invalid_model_profile", "API key env name must look like OPENAI_API_KEY")
        if provider != "fake" and api_key_value and not self._looks_like_provider_key(provider, api_key_value):
            raise ApiError("invalid_model_profile", self._api_key_message(provider))
        if base_url:
            self._validate_base_url(base_url)

    def _validate_base_url(self, base_url: str) -> None:
        parsed = urlparse(base_url)
        if parsed.scheme == "http" and parsed.hostname and self._is_vllm_internal_host(parsed.hostname):
            return
        if parsed.scheme != "https" or not parsed.netloc:
            raise ApiError("invalid_model_profile", "Model profile base_url must be an HTTPS URL")
        host = (parsed.hostname or "").lower()
        if host in BLOCKED_HOSTS:
            raise ApiError("invalid_model_profile", "Model profile base_url cannot target localhost")
        try:
            address = ipaddress.ip_address(host)
            if address.is_private or address.is_loopback or address.is_link_local:
                raise ApiError("invalid_model_profile", "Model profile base_url cannot target private IPs")
        except ValueError:
            pass
        allowed = get_settings().allowed_model_profile_base_urls
        if allowed and not any(base_url.rstrip("/").startswith(url) for url in allowed):
            raise ApiError("invalid_model_profile", "Model profile base_url is not in the allowlist")

    @staticmethod
    def _is_vllm_internal_host(host: str) -> bool:
        normalized = host.lower()
        return normalized in {"vllm", "vllm-server"} or normalized.startswith("vllm-")

    @staticmethod
    def _normalize_provider(provider: str) -> str:
        normalized = PROVIDER_ALIASES.get(provider.strip().lower())
        if not normalized or normalized not in VALID_PROVIDERS:
            raise ApiError("invalid_model_provider", "Unsupported model provider")
        return normalized

    @staticmethod
    def _normalize_model_type(model_type: str) -> str:
        normalized = model_type.strip().lower()
        if normalized not in VALID_MODEL_TYPES:
            raise ApiError("invalid_model_type", "Model profile type must be chat or embedding")
        return normalized

    @staticmethod
    def _validate_status(status_value: str) -> None:
        if status_value not in {"active", "inactive"}:
            raise ApiError("invalid_status", "Model profile status must be active or inactive")

    @staticmethod
    def _looks_like_provider_key(provider: str, api_key: str) -> bool:
        trimmed = api_key.strip()
        if provider == "openai":
            return trimmed.startswith(("sk-", "sk-proj-"))
        if provider in {"openai-compatible", "vllm"}:
            return bool(trimmed)
        if provider == "anthropic":
            return trimmed.startswith("sk-ant-")
        if provider == "gemini":
            return trimmed.startswith("AIza")
        return True

    @staticmethod
    def _api_key_message(provider: str) -> str:
        examples = {
            "openai": "OpenAI key must start with sk- or sk-proj-",
            "openai-compatible": "OpenAI-compatible key can use the provider-specific value, or leave it empty if the endpoint does not require a key",
            "vllm": "vLLM key can use the endpoint-specific value, or leave it empty if the endpoint does not require a key",
            "anthropic": "Anthropic key must start with sk-ant-",
            "gemini": "Gemini key must start with AIza",
        }
        return examples.get(provider, "API key format is invalid")

    @staticmethod
    def _require_admin(user: User) -> None:
        if user.role != "admin":
            raise ApiError("forbidden", "Admin role required", status.HTTP_403_FORBIDDEN)
