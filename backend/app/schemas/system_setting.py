from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.models.knowledge import RAG_EMBEDDING_DIMENSIONS

SUPPORTED_PROMPT_ASSET_EXTENSIONS = {"md", "txt"}


class RuntimeSettingsRead(BaseModel):
    max_selected_agents: int = Field(default=5, ge=1, le=20)
    chat_history_turns: int = Field(default=5, ge=0, le=50)
    max_prompt_chars: int = Field(default=100000, ge=100, le=100000)
    max_prompt_assets_per_agent: int = Field(default=12, ge=0, le=100)
    max_rag_assets_per_agent: int = Field(default=8, ge=0, le=100)
    max_prompt_asset_chars: int = Field(default=200000, ge=100, le=500000)
    max_prompt_asset_bytes: int = Field(default=1000000, ge=1000, le=10000000)
    prompt_asset_allowed_extensions: str = Field(default="md,txt", min_length=1, max_length=100)
    prompt_asset_parse_mode: Literal["plain_text", "compact_whitespace", "markdown_sections"] = "plain_text"
    max_tools_per_agent: int = Field(default=5, ge=1, le=20)
    max_tool_script_chars: int = Field(default=8000, ge=100, le=100000)
    max_tool_output_chars: int = Field(default=4000, ge=100, le=100000)
    tool_execution_backend: Literal["local", "opensandbox"] = "opensandbox"
    tool_test_execution_backend: Literal["local", "opensandbox"] = "opensandbox"
    opensandbox_tool_image: str = Field(default="multi-agent-tool-runtime:py312-stdlib", min_length=1, max_length=200)
    opensandbox_cpu: str = Field(default="500m", min_length=1, max_length=32)
    opensandbox_memory: str = Field(default="512Mi", min_length=1, max_length=32)
    opensandbox_timeout_pad_seconds: int = Field(default=10, ge=0, le=120)
    opensandbox_network_policy: Literal["deny_all", "allow_configured"] = "deny_all"
    rag_chunk_chars: int = Field(default=1200, ge=200, le=8000)
    rag_chunk_overlap_chars: int = Field(default=160, ge=0, le=4000)
    rag_top_k: int = Field(default=4, ge=1, le=20)
    rag_max_chunks_per_asset: int = Field(default=200, ge=1, le=5000)
    rag_max_chunks_per_version: int = Field(default=800, ge=1, le=20000)
    rag_search_max_asset_filters: int = Field(default=50, ge=1, le=500)
    rag_embedding_dimensions: int = Field(default=RAG_EMBEDDING_DIMENSIONS, ge=1)
    agent_loop_mode: Literal["legacy", "canary", "all"] = "all"
    agent_loop_canary_agent_version_ids: list[str] = []
    agent_loop_recursion_limit: int = Field(default=12, ge=1, le=25)
    agent_loop_max_tool_calls: int = Field(default=5, ge=0, le=50)

    @model_validator(mode="after")
    def validate_runtime_policy(self):
        if self.rag_chunk_overlap_chars > self.rag_chunk_chars // 2:
            raise ValueError("rag_chunk_overlap_chars must be less than or equal to half of rag_chunk_chars")
        if self.max_rag_assets_per_agent > self.max_prompt_assets_per_agent:
            raise ValueError("max_rag_assets_per_agent must be less than or equal to max_prompt_assets_per_agent")
        if self.rag_max_chunks_per_asset > self.rag_max_chunks_per_version:
            raise ValueError("rag_max_chunks_per_asset must be less than or equal to rag_max_chunks_per_version")
        if self.rag_embedding_dimensions != RAG_EMBEDDING_DIMENSIONS:
            raise ValueError("rag_embedding_dimensions is fixed by the current vector index")
        self.prompt_asset_allowed_extensions = normalize_extensions(self.prompt_asset_allowed_extensions)
        return self


class RuntimeSettingsUpdate(BaseModel):
    max_selected_agents: int | None = Field(default=None, ge=1, le=20)
    chat_history_turns: int | None = Field(default=None, ge=0, le=50)
    max_prompt_chars: int | None = Field(default=None, ge=100, le=100000)
    max_prompt_assets_per_agent: int | None = Field(default=None, ge=0, le=100)
    max_rag_assets_per_agent: int | None = Field(default=None, ge=0, le=100)
    max_prompt_asset_chars: int | None = Field(default=None, ge=100, le=500000)
    max_prompt_asset_bytes: int | None = Field(default=None, ge=1000, le=10000000)
    prompt_asset_allowed_extensions: str | None = Field(default=None, min_length=1, max_length=100)
    prompt_asset_parse_mode: Literal["plain_text", "compact_whitespace", "markdown_sections"] | None = None
    max_tools_per_agent: int | None = Field(default=None, ge=1, le=20)
    max_tool_script_chars: int | None = Field(default=None, ge=100, le=100000)
    max_tool_output_chars: int | None = Field(default=None, ge=100, le=100000)
    tool_execution_backend: Literal["local", "opensandbox"] | None = None
    tool_test_execution_backend: Literal["local", "opensandbox"] | None = None
    opensandbox_tool_image: str | None = Field(default=None, min_length=1, max_length=200)
    opensandbox_cpu: str | None = Field(default=None, min_length=1, max_length=32)
    opensandbox_memory: str | None = Field(default=None, min_length=1, max_length=32)
    opensandbox_timeout_pad_seconds: int | None = Field(default=None, ge=0, le=120)
    opensandbox_network_policy: Literal["deny_all", "allow_configured"] | None = None
    rag_chunk_chars: int | None = Field(default=None, ge=200, le=8000)
    rag_chunk_overlap_chars: int | None = Field(default=None, ge=0, le=4000)
    rag_top_k: int | None = Field(default=None, ge=1, le=20)
    rag_max_chunks_per_asset: int | None = Field(default=None, ge=1, le=5000)
    rag_max_chunks_per_version: int | None = Field(default=None, ge=1, le=20000)
    rag_search_max_asset_filters: int | None = Field(default=None, ge=1, le=500)
    agent_loop_mode: Literal["legacy", "canary", "all"] | None = None
    agent_loop_canary_agent_version_ids: list[str] | None = None
    agent_loop_recursion_limit: int | None = Field(default=None, ge=1, le=25)
    agent_loop_max_tool_calls: int | None = Field(default=None, ge=0, le=50)


def normalize_extensions(value: str) -> str:
    extensions = sorted(
        {
            item.strip().lower().lstrip(".")
            for item in value.split(",")
            if item.strip()
        }
    )
    if not extensions:
        raise ValueError("prompt_asset_allowed_extensions must include at least one extension")
    invalid = [
        item
        for item in extensions
        if not re.fullmatch(r"[a-z0-9]+", item) or item not in SUPPORTED_PROMPT_ASSET_EXTENSIONS
    ]
    if invalid:
        allowed = ", ".join(sorted(SUPPORTED_PROMPT_ASSET_EXTENSIONS))
        raise ValueError(f"prompt_asset_allowed_extensions only supports: {allowed}")
    return ",".join(extensions)
