from __future__ import annotations

from functools import lru_cache

from pydantic import AliasChoices, Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_ignore_empty=True, extra="ignore")

    app_name: str = "Multi Agent Platform"
    environment: str = "development"
    database_url: str = "sqlite+aiosqlite:///./agent_platform.db"
    runtime_base_url: str = "http://agent-runtime:8100"
    jwt_secret: str = "change-me"
    internal_service_token: str = "change-me-internal"
    llm_provider: str = "fake"
    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"
    anthropic_api_key: str = ""
    anthropic_base_url: str = "https://api.anthropic.com"
    anthropic_model: str = "claude-sonnet-4-20250514"
    anthropic_version: str = "2023-06-01"
    gemini_api_key: str = ""
    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta"
    gemini_model: str = "gemini-2.0-flash"
    openai_compatible_api_key: str = ""
    openai_compatible_base_url: str = ""
    openai_compatible_model: str = ""
    model_profile_base_url_allowlist: str = ""
    backend_cors_origins: str = Field(
        default=(
            "http://localhost:15173,http://127.0.0.1:15173,http://[::1]:15173"
        )
    )
    backend_cors_origin_regex: str = (
        r"http://(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|"
        r"172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|192\.168\.\d+\.\d+):15173"
    )
    max_prompt_chars: int = 100000
    max_prompt_asset_chars: int = 200000
    max_prompt_asset_bytes: int = 1000000
    max_prompt_assets_per_agent: int = 12
    max_rag_assets_per_agent: int = 8
    max_selected_agents: int = 5
    chat_history_turns: int = 5
    max_tools_per_agent: int = 5
    max_tool_script_chars: int = 8000
    max_tool_output_chars: int = 4000
    tool_execution_backend: str = "opensandbox"
    tool_test_execution_backend: str = "opensandbox"
    opensandbox_domain: str = Field(
        default="opensandbox-server:8090",
        validation_alias=AliasChoices("OPEN_SANDBOX_DOMAIN", "OPENSANDBOX_DOMAIN"),
    )
    opensandbox_protocol: str = Field(
        default="http",
        validation_alias=AliasChoices("OPEN_SANDBOX_PROTOCOL", "OPENSANDBOX_PROTOCOL"),
    )
    opensandbox_api_key: str = Field(
        default="",
        validation_alias=AliasChoices("OPEN_SANDBOX_API_KEY", "OPENSANDBOX_API_KEY"),
    )
    opensandbox_use_server_proxy: bool = Field(
        default=True,
        validation_alias=AliasChoices("OPEN_SANDBOX_USE_SERVER_PROXY", "OPENSANDBOX_USE_SERVER_PROXY"),
    )
    opensandbox_tool_image: str = Field(
        default="multi-agent-tool-runtime:py312-stdlib",
        validation_alias=AliasChoices("OPEN_SANDBOX_TOOL_IMAGE", "OPENSANDBOX_TOOL_IMAGE"),
    )
    opensandbox_cpu: str = Field(
        default="500m",
        validation_alias=AliasChoices("OPEN_SANDBOX_CPU", "OPENSANDBOX_CPU"),
    )
    opensandbox_memory: str = Field(
        default="512Mi",
        validation_alias=AliasChoices("OPEN_SANDBOX_MEMORY", "OPENSANDBOX_MEMORY"),
    )
    opensandbox_timeout_pad_seconds: int = Field(
        default=10,
        validation_alias=AliasChoices("OPEN_SANDBOX_TIMEOUT_PAD_SECONDS", "OPENSANDBOX_TIMEOUT_PAD_SECONDS"),
    )
    opensandbox_network_policy: str = Field(
        default="deny_all",
        validation_alias=AliasChoices("OPEN_SANDBOX_NETWORK_POLICY", "OPENSANDBOX_NETWORK_POLICY"),
    )
    prompt_preview_chars: int = 1200
    system_prompt_guardrail_enabled: bool = False
    file_storage_root: str = ".data/prompt_store"
    prompt_asset_allowed_extensions: str = "md,txt"
    prompt_asset_parse_mode: str = "plain_text"
    rag_chunk_chars: int = 1200
    rag_chunk_overlap_chars: int = 160
    rag_top_k: int = 4
    rag_max_chunks_per_asset: int = 200
    rag_max_chunks_per_version: int = 800
    rag_search_max_asset_filters: int = 50
    rag_embedding_dimensions: int = 64
    default_model_provider: str = "fake"
    default_model_name: str = "fake-deterministic"
    agent_loop_mode: str = "all"
    agent_loop_canary_agent_version_ids: str = ""
    agent_loop_recursion_limit: int = 12
    agent_loop_max_tool_calls: int = 5

    @model_validator(mode="after")
    def require_production_secrets(self) -> "Settings":
        if self.environment.lower() not in {"production", "prod"}:
            return self

        insecure_values = {"", "change-me", "change-me-internal", "change-me-in-local-dev"}
        invalid_fields = [
            field_name
            for field_name, value in {
                "JWT_SECRET": self.jwt_secret,
                "INTERNAL_SERVICE_TOKEN": self.internal_service_token,
            }.items()
            if value.strip().lower() in insecure_values
        ]
        default_database_urls = {
            "sqlite+aiosqlite:///./agent_platform.db",
            "postgresql+asyncpg://agent_platform:agent_platform@postgres:5432/agent_platform",
        }
        if self.database_url in default_database_urls:
            invalid_fields.append("DATABASE_URL")

        if invalid_fields:
            fields = ", ".join(invalid_fields)
            raise ValueError(f"Production requires non-default values for: {fields}")
        return self

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.backend_cors_origins.split(",") if origin.strip()]

    @property
    def allowed_model_profile_base_urls(self) -> list[str]:
        return [
            url.strip().rstrip("/")
            for url in self.model_profile_base_url_allowlist.split(",")
            if url.strip()
        ]


@lru_cache
def get_settings() -> Settings:
    return Settings()
