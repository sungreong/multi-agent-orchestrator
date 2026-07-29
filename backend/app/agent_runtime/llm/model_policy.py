from __future__ import annotations

from typing import Any

from app.agent_runtime.state import RuntimeAgent
from app.core.config import get_settings


def resolve_model_config(agent: RuntimeAgent) -> dict[str, Any]:
    settings = get_settings()
    declared_provider = agent.get("model_provider") or settings.default_model_provider
    declared_model = agent.get("model_name") or settings.default_model_name
    declared_temperature = agent.get("temperature", 0.2)
    declared_max_tokens = agent.get("max_output_tokens", 800)

    effective_provider = agent.get("effective_model_provider") or declared_provider
    effective_model = agent.get("effective_model_name") or declared_model
    effective_temperature = (
        agent.get("effective_temperature")
        if agent.get("effective_temperature") is not None
        else declared_temperature
    )
    effective_max_tokens = (
        agent.get("effective_max_output_tokens")
        if agent.get("effective_max_output_tokens") is not None
        else declared_max_tokens
    )
    base_url = agent.get("effective_base_url") or ""
    api_key_env_name = agent.get("effective_api_key_env_name") or ""
    api_key_value = agent.get("effective_api_key_value") or ""

    if not agent.get("effective_model_provider"):
        effective_provider, effective_model, base_url, api_key_env_name = _legacy_env_override(
            declared_provider,
            declared_model,
            settings,
        )

    override_applied = bool(agent.get("model_override_applied"))
    if not override_applied:
        override_applied = (
            effective_provider != declared_provider
            or effective_model != declared_model
            or effective_temperature != declared_temperature
            or effective_max_tokens != declared_max_tokens
        )

    return {
        "model_provider": _normalize_provider(effective_provider),
        "model_name": effective_model,
        "temperature": effective_temperature,
        "max_output_tokens": effective_max_tokens,
        "base_url": base_url,
        "api_key_env_name": api_key_env_name,
        "api_key_value": api_key_value,
        "declared_model_provider": declared_provider,
        "declared_model_name": declared_model,
        "declared_temperature": declared_temperature,
        "declared_max_output_tokens": declared_max_tokens,
        "runtime_model_profile_id": agent.get("runtime_model_profile_id"),
        "runtime_model_profile_name": agent.get("runtime_model_profile_name"),
        "model_override_applied": override_applied,
        "model_override_reason": agent.get("model_override_reason", "declared_or_env"),
    }


def _legacy_env_override(declared_provider: str, declared_model: str, settings) -> tuple[str, str, str, str]:
    provider = _normalize_provider(declared_provider or settings.llm_provider)
    model = declared_model
    base_url = ""
    api_key_env_name = ""
    env_provider = _normalize_provider(settings.llm_provider)
    if provider == "fake" and env_provider != "fake":
        provider = env_provider

    if provider == "openai":
        if not model or model.startswith("fake"):
            model = settings.openai_model
        base_url = settings.openai_base_url
        api_key_env_name = "OPENAI_API_KEY"
    elif provider == "anthropic":
        if not model or model.startswith("fake"):
            model = settings.anthropic_model
        base_url = settings.anthropic_base_url
        api_key_env_name = "ANTHROPIC_API_KEY"
    elif provider == "gemini":
        if not model or model.startswith("fake"):
            model = settings.gemini_model
        base_url = settings.gemini_base_url
        api_key_env_name = "GEMINI_API_KEY"
    elif provider == "openai-compatible":
        if not model or model.startswith("fake"):
            model = settings.openai_compatible_model or settings.openai_model
        base_url = settings.openai_compatible_base_url
        api_key_env_name = "OPENAI_COMPATIBLE_API_KEY"
    elif provider == "vllm":
        if not model or model.startswith("fake"):
            model = settings.openai_compatible_model or settings.openai_model
        base_url = settings.openai_compatible_base_url
        api_key_env_name = "OPENAI_COMPATIBLE_API_KEY"

    return provider, model, base_url, api_key_env_name


def _normalize_provider(provider: str) -> str:
    value = (provider or "fake").strip().lower().replace("_", "-")
    aliases = {
        "gpt": "openai",
        "claude": "anthropic",
        "google": "gemini",
        "compatible": "openai-compatible",
        "vllm": "vllm",
    }
    return aliases.get(value, value)
