from __future__ import annotations

import os

from app.agent_runtime.budget import wrap_llm_client
from app.agent_runtime.llm.anthropic import AnthropicLLMClient
from app.agent_runtime.llm.fake import FakeLLMClient
from app.agent_runtime.llm.gemini import GeminiLLMClient
from app.agent_runtime.llm.model_policy import resolve_model_config
from app.agent_runtime.llm.openai import OpenAILLMClient
from app.agent_runtime.llm.protocol import LLMClient
from app.agent_runtime.state import RuntimeAgent
from app.core.config import get_settings


def get_llm_client(agent: RuntimeAgent) -> LLMClient:
    """Return the provider client, wrapped by the active run budget (if any)."""
    return wrap_llm_client(_build_llm_client(agent))


def _build_llm_client(agent: RuntimeAgent) -> LLMClient:
    settings = get_settings()
    config = resolve_model_config(agent)
    provider = config["model_provider"]

    if provider == "openai":
        return OpenAILLMClient(
            api_key=_api_key(config["api_key_env_name"], config["api_key_value"], settings.openai_api_key),
            base_url=config["base_url"] or settings.openai_base_url,
            model=config["model_name"],
            temperature=config["temperature"],
            max_output_tokens=config["max_output_tokens"],
        )
    if provider in {"openai-compatible", "vllm"}:
        return OpenAILLMClient(
            api_key=_api_key(config["api_key_env_name"], config["api_key_value"], settings.openai_compatible_api_key),
            base_url=config["base_url"] or settings.openai_compatible_base_url,
            model=config["model_name"],
            temperature=config["temperature"],
            max_output_tokens=config["max_output_tokens"],
        )
    if provider == "anthropic":
        return AnthropicLLMClient(
            api_key=_api_key(config["api_key_env_name"], config["api_key_value"], settings.anthropic_api_key),
            base_url=config["base_url"] or settings.anthropic_base_url,
            model=config["model_name"],
            temperature=config["temperature"],
            max_output_tokens=config["max_output_tokens"],
            anthropic_version=settings.anthropic_version,
        )
    if provider == "gemini":
        return GeminiLLMClient(
            api_key=_api_key(config["api_key_env_name"], config["api_key_value"], settings.gemini_api_key),
            base_url=config["base_url"] or settings.gemini_base_url,
            model=config["model_name"],
            temperature=config["temperature"],
            max_output_tokens=config["max_output_tokens"],
        )

    return FakeLLMClient()


def _api_key(env_name: str, direct_value: str, fallback: str) -> str:
    if direct_value:
        return direct_value
    if env_name:
        return os.getenv(env_name) or fallback
    return fallback
