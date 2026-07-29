from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.config import get_settings
from app.core.errors import ApiError
from app.models.knowledge import RAG_EMBEDDING_DIMENSIONS
from app.models.system_setting import SystemSetting
from app.models.user import User
from app.schemas.system_setting import RuntimeSettingsRead, RuntimeSettingsUpdate
from app.services.audit_service import write_audit

RUNTIME_SETTING_KEYS = (
    "max_selected_agents",
    "chat_history_turns",
    "max_prompt_chars",
    "max_prompt_assets_per_agent",
    "max_rag_assets_per_agent",
    "max_prompt_asset_chars",
    "max_prompt_asset_bytes",
    "prompt_asset_allowed_extensions",
    "prompt_asset_parse_mode",
    "max_tools_per_agent",
    "max_tool_script_chars",
    "max_tool_output_chars",
    "tool_execution_backend",
    "tool_test_execution_backend",
    "opensandbox_tool_image",
    "opensandbox_cpu",
    "opensandbox_memory",
    "opensandbox_timeout_pad_seconds",
    "opensandbox_network_policy",
    "rag_chunk_chars",
    "rag_chunk_overlap_chars",
    "rag_top_k",
    "rag_max_chunks_per_asset",
    "rag_max_chunks_per_version",
    "rag_search_max_asset_filters",
    "agent_loop_mode",
    "agent_loop_canary_agent_version_ids",
    "agent_loop_recursion_limit",
    "agent_loop_max_tool_calls",
)


class SystemSettingsService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_runtime_settings(self) -> RuntimeSettingsRead:
        values = self._defaults()
        try:
            rows = list(
                (
                    await self.session.scalars(
                        select(SystemSetting).where(SystemSetting.key.in_(RUNTIME_SETTING_KEYS))
                    )
                ).all()
            )
        except (OperationalError, OSError):
            return self._validated(values)
        for row in rows:
            if isinstance(row.value_json, dict) and "value" in row.value_json:
                values[row.key] = row.value_json["value"]
        return self._validated(values)

    async def update_runtime_settings(
        self,
        admin: User,
        payload: RuntimeSettingsUpdate,
        request_id: str,
    ) -> RuntimeSettingsRead:
        if admin.role != "admin":
            raise ApiError("forbidden", "Admin role required", status.HTTP_403_FORBIDDEN)
        before = await self.get_runtime_settings()
        updates = payload.model_dump(exclude_unset=True)
        if not updates:
            return before
        values = before.model_dump()
        values.update(updates)
        after = self._validated(values)
        for key, value in updates.items():
            row = await self.session.get(SystemSetting, key)
            if row is None:
                row = SystemSetting(key=key)
                self.session.add(row)
            row.value_json = {"value": getattr(after, key)}
            row.updated_by_user_id = admin.id
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="system_settings.updated",
            entity_type="system_settings",
            entity_id="runtime",
            request_id=request_id,
            metadata={
                "before": before.model_dump(),
                "after": after.model_dump(),
                "changed_fields": sorted(updates.keys()),
            },
        )
        await self.session.commit()
        return after

    @staticmethod
    def _defaults() -> dict[str, Any]:
        settings = get_settings()
        return {
            "max_selected_agents": settings.max_selected_agents,
            "chat_history_turns": settings.chat_history_turns,
            "max_prompt_chars": settings.max_prompt_chars,
            "max_prompt_assets_per_agent": settings.max_prompt_assets_per_agent,
            "max_rag_assets_per_agent": settings.max_rag_assets_per_agent,
            "max_prompt_asset_chars": settings.max_prompt_asset_chars,
            "max_prompt_asset_bytes": settings.max_prompt_asset_bytes,
            "prompt_asset_allowed_extensions": settings.prompt_asset_allowed_extensions,
            "prompt_asset_parse_mode": settings.prompt_asset_parse_mode,
            "max_tools_per_agent": settings.max_tools_per_agent,
            "max_tool_script_chars": settings.max_tool_script_chars,
            "max_tool_output_chars": settings.max_tool_output_chars,
            "tool_execution_backend": settings.tool_execution_backend,
            "tool_test_execution_backend": settings.tool_test_execution_backend,
            "opensandbox_tool_image": settings.opensandbox_tool_image,
            "opensandbox_cpu": settings.opensandbox_cpu,
            "opensandbox_memory": settings.opensandbox_memory,
            "opensandbox_timeout_pad_seconds": settings.opensandbox_timeout_pad_seconds,
            "opensandbox_network_policy": settings.opensandbox_network_policy,
            "rag_chunk_chars": settings.rag_chunk_chars,
            "rag_chunk_overlap_chars": settings.rag_chunk_overlap_chars,
            "rag_top_k": settings.rag_top_k,
            "rag_max_chunks_per_asset": settings.rag_max_chunks_per_asset,
            "rag_max_chunks_per_version": settings.rag_max_chunks_per_version,
            "rag_search_max_asset_filters": settings.rag_search_max_asset_filters,
            "rag_embedding_dimensions": RAG_EMBEDDING_DIMENSIONS,
            "agent_loop_mode": settings.agent_loop_mode,
            "agent_loop_canary_agent_version_ids": _csv_list(
                settings.agent_loop_canary_agent_version_ids
            ),
            "agent_loop_recursion_limit": settings.agent_loop_recursion_limit,
            "agent_loop_max_tool_calls": settings.agent_loop_max_tool_calls,
        }

    @staticmethod
    def _validated(values: dict[str, Any]) -> RuntimeSettingsRead:
        try:
            return RuntimeSettingsRead(**values)
        except ValueError as exc:
            raise ApiError("invalid_system_settings", str(exc), 422) from exc


def _csv_list(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]
