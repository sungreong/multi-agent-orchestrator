from __future__ import annotations

import hashlib
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.agent import Agent, AgentVersion, PromptAsset
from app.models.tool import AgentVersionTool
from app.services.document_revisions import original_text
from app.services.prompt_file_service import PromptFileService
from app.services.rag_service import RagIndexService
from app.services.release_metadata import agent_identity_snapshot


def mark_draft_snapshot(agent: Agent, version: AgentVersion) -> None:
    config = dict(version.runtime_config_json or {})
    config["agent_identity"] = config.get("agent_identity") or agent_identity_snapshot(agent)
    config["draft_saved_at"] = datetime.now(UTC).isoformat()
    version.lifecycle_status = "draft_snapshot"
    version.runtime_config_json = config


async def copy_version_as_draft(
    session: AsyncSession,
    agent: Agent,
    source_version: AgentVersion,
    *,
    runtime_config_overrides: dict | None = None,
) -> AgentVersion:
    runtime_config = dict(source_version.runtime_config_json or {})
    runtime_config.pop("draft_saved_at", None)
    runtime_config.update(runtime_config_overrides or {})
    draft, _ = await _copy_version(session, agent, source_version, "draft", runtime_config)
    return draft


def draft_update_has_changes(
    agent: Agent,
    version: AgentVersion,
    updates: dict,
    resolved_model: tuple[str, str] | None,
) -> bool:
    for field in ["name", "short_description", "long_description"]:
        if field in updates and getattr(agent, field) != updates[field]:
            return True
    if "system_prompt" in updates:
        current_prompt = PromptFileService().read_version_system_prompt(version)
        if current_prompt != updates["system_prompt"]:
            return True
    if updates.get("search_mode") and (version.runtime_config_json or {}).get("search_mode", "auto") != updates["search_mode"]:
        return True
    if "temperature" in updates and version.temperature != updates["temperature"]:
        return True
    if "max_output_tokens" in updates and version.max_output_tokens != updates["max_output_tokens"]:
        return True
    if (
        "example_questions" in updates
        and list(version.example_questions) != updates["example_questions"]
    ):
        return True
    if (
        resolved_model is not None
        and (version.model_provider, version.model_name) != resolved_model
    ):
        return True
    if "tool_ids" in updates and updates["tool_ids"] is not None:
        current_tool_ids = [
            link.tool_id
            for link in sorted(version.tool_links, key=lambda item: item.sort_order)
            if link.tool_id
        ]
        if current_tool_ids != updates["tool_ids"]:
            return True
    return False


def version_identity(version: AgentVersion) -> dict[str, str] | None:
    identity = (version.runtime_config_json or {}).get("agent_identity")
    if not isinstance(identity, dict):
        return None
    return {
        "name": str(identity.get("name") or ""),
        "short_description": str(identity.get("short_description") or ""),
        "long_description": str(identity.get("long_description") or ""),
    }


async def copy_version_for_publish_review(
    session: AsyncSession,
    agent: Agent,
    source_version: AgentVersion,
    request_id: str,
    release_note: str,
    full_prompt: str,
) -> tuple[AgentVersion, int]:
    runtime_config = dict(source_version.runtime_config_json or {})
    for field in ("reactivated_from", "review_comment", "published_at", "published_by_user_id"):
        runtime_config.pop(field, None)
    runtime_config["source_draft_version_id"] = source_version.id
    runtime_config["build_request_id"] = request_id
    runtime_config["release_note"] = release_note
    runtime_config["release_status"] = "pending_review"
    runtime_config["previous_published_version_id"] = agent.current_published_version_id
    runtime_config["agent_identity"] = agent_identity_snapshot(agent)
    return await _copy_version(
        session, agent, source_version, "pending_review", runtime_config, full_prompt
    )


async def _copy_version(
    session: AsyncSession,
    agent: Agent,
    source_version: AgentVersion,
    status: str,
    runtime_config: dict,
    full_prompt: str | None = None,
) -> tuple[AgentVersion, int]:
    files = PromptFileService()
    if full_prompt is None:
        full_prompt = files.read_version_system_prompt(source_version)
    prompt_extension = (
        source_version.system_prompt_path.rsplit(".", 1)[-1]
        if source_version.system_prompt_path
        else "txt"
    )
    prompt_ref_id, prompt_path, prompt_preview = files.write_text(
        "system_prompts",
        full_prompt,
        prompt_extension,
    )
    next_version = AgentVersion(
        agent_id=agent.id,
        version_number=max((item.version_number for item in agent.versions), default=0) + 1,
        lifecycle_status=status,
        system_prompt=prompt_preview,
        system_prompt_ref_id=prompt_ref_id,
        system_prompt_path=prompt_path,
        model_provider=source_version.model_provider,
        model_name=source_version.model_name,
        temperature=source_version.temperature,
        max_output_tokens=source_version.max_output_tokens,
        runtime_config_json=runtime_config,
    )
    session.add(next_version)
    await session.flush()

    copies: list[tuple[str, PromptAsset]] = []
    rag_index = RagIndexService(session)
    for asset in sorted(source_version.prompt_assets, key=lambda item: item.sort_order):
        content = original_text(asset)
        content_ref_id, content_path, content_preview = files.write_text(
            "prompt_assets",
            content,
            asset.file_type,
        )
        encoded = content.encode()
        cloned_asset = PromptAsset(
            agent_version_id=next_version.id,
            file_name=asset.file_name,
            file_type=asset.file_type,
            source_type=asset.source_type,
            usage_mode=asset.usage_mode,
            content_text=content_preview,
            content_ref_id=content_ref_id,
            content_path=content_path,
            document_meta=dict(asset.document_meta or {}),
            checksum=hashlib.sha256(encoded).hexdigest(),
            file_size=len(encoded),
            sort_order=asset.sort_order,
        )
        session.add(cloned_asset)
        copies.append((asset.id, cloned_asset))

    if copies:
        await session.flush()
    rag_chunk_count = 0
    for original_id, cloned_asset in copies:
        if original_id == runtime_config.get("system_prompt_asset_id"):
            next_version.runtime_config_json = {
                **runtime_config,
                "system_prompt_asset_id": cloned_asset.id,
            }
        rag_chunk_count += await rag_index.index_asset(cloned_asset)

    for link in sorted(source_version.tool_links, key=lambda item: item.sort_order):
        if link.tool_id:
            session.add(
                AgentVersionTool(
                    agent_version_id=next_version.id,
                    tool_id=link.tool_id,
                    sort_order=link.sort_order,
                )
            )

    return next_version, rag_chunk_count


def agent_snapshot(
    agent: Agent, version: AgentVersion | None, tool_ids: list[str] | None = None
) -> dict:
    tools = []
    if tool_ids is not None:
        tools = [{"tool_id": tool_id} for tool_id in tool_ids]
    elif version is not None:
        tool_links = version.__dict__.get("tool_links", [])
        tools = [
            {
                "tool_id": link.tool_id,
                "tool_name": link.tool.name if link.tool else "",
                "tool_version_number": link.tool.version_number if link.tool else None,
                "tool_status": link.tool.status if link.tool else "missing",
            }
            for link in tool_links
        ]
    return {
        "id": agent.id,
        "name": agent.name,
        "short_description": agent.short_description,
        "visibility": agent.visibility,
        "status": agent.status,
        "current_published_version_id": agent.current_published_version_id,
        "version": None
        if version is None
        else {
            "id": version.id,
            "version_number": version.version_number,
            "lifecycle_status": version.lifecycle_status,
            "system_prompt_ref_id": version.system_prompt_ref_id,
            "system_prompt_path": version.system_prompt_path,
            "system_prompt_sha256": hashlib.sha256(version.system_prompt.encode()).hexdigest(),
            "model_provider": version.model_provider,
            "model_name": version.model_name,
            "search_mode": (version.runtime_config_json or {}).get("search_mode", "auto"),
            "temperature": version.temperature,
            "max_output_tokens": version.max_output_tokens,
            "example_questions": version.example_questions,
            "tools": tools,
        },
    }
