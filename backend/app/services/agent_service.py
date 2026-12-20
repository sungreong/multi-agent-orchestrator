from __future__ import annotations

import re

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.agent_runtime.agent_io import model_config
from app.agent_runtime.llm.factory import get_llm_client
from app.core.config import get_settings
from app.core.errors import ApiError
from app.models.agent import Agent, AgentVersion, PromptAsset, PublishRequest
from app.models.guardrail import GuardrailReport
from app.models.knowledge import AgentKnowledgeChunk
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCreate, AgentDraftUpdate, DocumentLabels
from app.services import agent_versions, release_models
from app.services import document_revisions as revisions
from app.services.audit_service import write_audit
from app.services.builtin_tools import (
    MARKDOWN_GREP_TOOL_NAME,
    RAG_TOOL_NAME,
    contextual_tool_payload,
    is_contextual_tool_type,
    run_contextual_tool,
)
from app.services.document_research import document_settings
from app.services.grep_keyword_service import grep_keywords
from app.services.guardrail_service import GuardrailService
from app.services.markdown_context_search_service import MarkdownContextSearchService
from app.services.model_profile_service import ModelProfileService
from app.services.prompt_compile_service import PromptCompileService
from app.services.prompt_file_service import PromptFileService
from app.services.rag_service import RagIndexService
from app.services.release_metadata import agent_identity_snapshot
from app.services.search_query_rewriter import rewrite_search_query
from app.services.system_settings_service import SystemSettingsService
from app.services.tool_payload import build_tool_payload
from app.services.tool_service import ToolService


class AgentService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = AgentRepository(session)
        self.guardrails = GuardrailService()

    async def create_agent(self, user: User, payload: AgentCreate, request_id: str) -> Agent:
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        self._require_prompt_within_limit(payload.system_prompt, runtime_settings.max_prompt_chars)
        self._require_system_prompt_guardrail_pass(payload.system_prompt)
        prompt_ref_id, prompt_path, prompt_preview = PromptFileService().write_text(
            "system_prompts", payload.system_prompt
        )
        agent = Agent(
            owner_user_id=user.id,
            name=payload.name,
            short_description=payload.short_description,
            long_description=payload.long_description,
        )
        self.session.add(agent)
        await self.session.flush()
        model_provider, model_name = await self._resolve_model_for_agent_write(
            user,
            payload.model_provider,
            payload.model_name,
        )
        version = AgentVersion(
            agent_id=agent.id,
            version_number=1,
            system_prompt=prompt_preview,
            system_prompt_ref_id=prompt_ref_id,
            system_prompt_path=prompt_path,
            model_provider=model_provider,
            model_name=model_name,
            temperature=payload.temperature,
            max_output_tokens=payload.max_output_tokens,
            runtime_config_json=self._runtime_config_with_examples({"search_mode": payload.search_mode}, payload.example_questions),
        )
        self.session.add(version)
        if payload.tool_ids:
            await ToolService(self.session).replace_version_tools(
                user, version, payload.tool_ids, request_id, commit=False
            )
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="agent.created",
            entity_type="agent",
            entity_id=agent.id,
            request_id=request_id,
            metadata={"after": agent_versions.agent_snapshot(agent, version, tool_ids=payload.tool_ids)},
        )
        await self.session.commit()
        return await self.repo.get_agent(agent.id) or agent

    async def require_agent_access(self, user: User, agent_id: str) -> Agent:
        agent = await self.repo.get_agent(agent_id)
        if not agent:
            raise ApiError("not_found", "Agent not found", status.HTTP_404_NOT_FOUND)
        if user.role != "admin" and agent.owner_user_id != user.id:
            raise ApiError("forbidden", "You cannot access this private agent", status.HTTP_403_FORBIDDEN)
        return agent

    async def update_draft(
        self, user: User, agent_id: str, payload: AgentDraftUpdate, request_id: str
    ) -> Agent:
        await revisions.lock_agent(self.session, agent_id)
        agent = await self.require_agent_access(user, agent_id)
        version = await self.repo.get_draft_version(agent.id)
        before = agent_versions.agent_snapshot(agent, version)
        updates = payload.model_dump(exclude_unset=True)
        if version and updates.get("system_prompt") == version.system_prompt:
            updates.pop("system_prompt", None)
        if "system_prompt" in updates:
            runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
            self._require_prompt_within_limit(updates["system_prompt"], runtime_settings.max_prompt_chars)
            self._require_system_prompt_guardrail_pass(updates["system_prompt"])
        resolved_model: tuple[str, str] | None = None
        if "model_provider" in updates or "model_name" in updates:
            resolved_model = await self._resolve_model_for_agent_write(
                user,
                updates.get("model_provider", version.model_provider if version else "fake"),
                updates.get("model_name", version.model_name if version else "fake-deterministic"),
            )
        if version is not None and not agent_versions.draft_update_has_changes(agent, version, updates, resolved_model):
            return agent
        if version is None:
            latest = max((item.version_number for item in agent.versions), default=0)
            version = AgentVersion(agent_id=agent.id, version_number=latest + 1)
            self.session.add(version)
        else:
            version = await self._create_next_draft_snapshot(agent, version)
        for field in ["name", "short_description", "long_description"]:
            if field in updates:
                setattr(agent, field, updates[field])
        if "system_prompt" in updates:
            prompt_ref_id, prompt_path, prompt_preview = PromptFileService().write_text(
                "system_prompts", updates["system_prompt"]
            )
            version.system_prompt = prompt_preview
            version.system_prompt_ref_id = prompt_ref_id
            version.system_prompt_path = prompt_path
        for field in ["temperature", "max_output_tokens"]:
            if field in updates:
                setattr(version, field, updates[field])
        if "example_questions" in updates:
            version.runtime_config_json = self._runtime_config_with_examples(
                version.runtime_config_json,
                updates["example_questions"],
            )
        if resolved_model is not None:
            version.model_provider, version.model_name = resolved_model
        if "tool_ids" in updates and updates["tool_ids"] is not None:
            await ToolService(self.session).replace_version_tools(
                user, version, updates["tool_ids"], request_id, commit=False
            )
        version_config = dict(version.runtime_config_json or {})
        if updates.get("search_mode"):
            version_config["search_mode"] = updates["search_mode"]
        version_config["agent_identity"] = agent_identity_snapshot(agent)
        version.runtime_config_json = version_config
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="agent.draft_updated",
            entity_type="agent",
            entity_id=agent.id,
            request_id=request_id,
            metadata={
                "before": before,
                "after": agent_versions.agent_snapshot(
                    agent,
                    version,
                    tool_ids=updates.get("tool_ids") if "tool_ids" in updates else None,
                ),
                "changed_fields": sorted(updates.keys()),
            },
        )
        updated_agent_id = agent.id
        await self.session.commit()
        return await self.repo.get_agent(updated_agent_id) or agent

    async def _create_next_draft_snapshot(self, agent: Agent, source_version: AgentVersion) -> AgentVersion:
        agent_versions.mark_draft_snapshot(agent, source_version)
        return await agent_versions.copy_version_as_draft(
            self.session,
            agent,
            source_version,
            runtime_config_overrides={"previous_draft_version_id": source_version.id},
        )

    async def restore_draft_from_version(
        self,
        user: User,
        agent_id: str,
        source_version_id: str,
        request_id: str,
    ) -> Agent:
        await revisions.lock_agent(self.session, agent_id)
        agent = await self.require_agent_access(user, agent_id)
        source_version = await self.repo.get_version(source_version_id)
        if source_version is None or source_version.agent_id != agent.id:
            raise ApiError("not_found", "Agent version not found", status.HTTP_404_NOT_FOUND)
        current_draft = await self.repo.get_draft_version(agent.id)
        if current_draft is not None and current_draft.id == source_version.id:
            return agent
        before = agent_versions.agent_snapshot(agent, current_draft)
        if current_draft is not None:
            agent_versions.mark_draft_snapshot(agent, current_draft)

        identity = agent_versions.version_identity(source_version) or agent_identity_snapshot(agent)
        agent.name = identity["name"] or agent.name
        agent.short_description = identity["short_description"]
        agent.long_description = identity["long_description"]
        restored = await agent_versions.copy_version_as_draft(
            self.session,
            agent,
            source_version,
            runtime_config_overrides={
                "restored_from_version_id": source_version.id,
                "agent_identity": agent_identity_snapshot(agent),
            },
        )
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="agent.draft_restored",
            entity_type="agent",
            entity_id=agent.id,
            request_id=request_id,
            metadata={
                "before": before,
                "after": agent_versions.agent_snapshot(agent, restored),
                "source_version_id": source_version.id,
            },
        )
        await self.session.commit()
        return await self.repo.get_agent(agent.id) or agent

    async def upload_prompt_asset(
        self,
        user: User,
        agent_id: str,
        file_name: str,
        content: str,
        request_id: str,
        *,
        source_type: str = "file",
        usage_mode: str = "prompt_context",
        restored_from: int | None = None,
        revision_note: str = "",
        revision_reason: str = "",
        labels: DocumentLabels | None = None,
    ) -> PromptAsset:
        return await revisions.upload(
            self, user, agent_id, file_name, content, request_id, source_type, usage_mode,
            restored_from, revision_note, labels, revision_reason,
        )

    async def create_text_prompt_asset(
        self,
        user: User,
        agent_id: str,
        title: str,
        file_type: str,
        content: str,
        usage_mode: str,
        request_id: str,
        labels: DocumentLabels | None = None,
    ) -> PromptAsset:
        safe_type = file_type.lower().lstrip(".")
        if safe_type not in {"md", "txt"}:
            raise ApiError("invalid_file_type", "Only txt and md text assets are allowed")
        title = title.strip()
        if not title:
            raise ApiError("invalid_name", "문서 이름을 입력하세요.")
        file_name = title if title.lower().endswith(f".{safe_type}") else f"{title}.{safe_type}"
        return await self.upload_prompt_asset(
            user,
            agent_id,
            file_name,
            content,
            request_id,
            source_type="text",
            usage_mode=usage_mode,
            labels=labels,
        )

    async def update_prompt_asset_mode(
        self,
        user: User,
        agent_id: str,
        asset_id: str,
        usage_mode: str,
        request_id: str,
    ) -> PromptAsset:
        version = await revisions.draft_for_write(self, user, agent_id)
        asset = await self.session.get(PromptAsset, asset_id)
        if asset is None or asset.agent_version_id != version.id:
            raise ApiError("not_found", "Prompt asset not found", status.HTTP_404_NOT_FOUND)
        next_usage_mode = self._validate_asset_usage_mode(usage_mode)
        if next_usage_mode == "rag" and asset.usage_mode != "rag":
            settings = await SystemSettingsService(self.session).get_runtime_settings()
            rag_asset_count = sum(1 for item in version.prompt_assets if item.usage_mode == "rag")
            if rag_asset_count >= settings.max_rag_assets_per_agent:
                raise ApiError("rag_asset_limit_exceeded", "RAG document count exceeds admin policy")
        before = asset.usage_mode
        if before == next_usage_mode:
            return asset
        if "system_prompt" in {before, next_usage_mode}:
            raise ApiError("prompt_in_use", "시스템 지시문 전용 메뉴를 사용하세요.", 409)
        parent_id = await revisions.preserve(self.session, version, asset, user)
        asset.usage_mode = next_usage_mode
        revisions.record(self.session, version, asset, user, "mode", parent_id=parent_id)
        chunk_count = await RagIndexService(self.session).index_asset(asset)
        if asset.usage_mode == "rag":
            await self._attach_rag_document_tools(user, version, request_id)
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="prompt_asset.mode_updated",
            entity_type="prompt_asset",
            entity_id=asset.id,
            request_id=request_id,
            metadata={"before": before, "after": asset.usage_mode, "rag_chunk_count": chunk_count},
        )
        await self.session.commit()
        return asset

    async def use_prompt_asset_as_system_prompt(
        self, user: User, agent_id: str, asset_id: str, request_id: str
    ) -> Agent:
        version = await revisions.draft_for_write(self, user, agent_id)
        asset = await self.session.get(PromptAsset, asset_id)
        if asset is None or asset.agent_version_id != version.id:
            raise ApiError("not_found", "Prompt asset not found", status.HTTP_404_NOT_FOUND)
        content = revisions.original_text(asset)
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        self._require_prompt_within_limit(content, runtime_settings.max_prompt_chars)
        self._require_system_prompt_guardrail_pass(content)
        for item in version.prompt_assets:
            if item.usage_mode == "system_prompt":
                parent_id = await revisions.preserve(self.session, version, item, user)
                item.usage_mode = "prompt_context"
                revisions.record(self.session, version, item, user, "mode", parent_id=parent_id)
        parent_id = await revisions.preserve(self.session, version, asset, user)
        asset.usage_mode = "system_prompt"
        revisions.record(self.session, version, asset, user, "promoted", parent_id=parent_id)
        await RagIndexService(self.session).delete_asset_index(asset.id)
        prompt_ref_id, prompt_path, prompt_preview = PromptFileService().write_text(
            "system_prompts", content, asset.file_type
        )
        version.system_prompt = prompt_preview
        version.system_prompt_ref_id = prompt_ref_id
        version.system_prompt_path = prompt_path
        config = dict(version.runtime_config_json or {})
        config["system_prompt_asset_id"] = asset.id
        version.runtime_config_json = config
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="prompt_asset.used_as_system_prompt",
            entity_type="agent",
            entity_id=agent_id,
            request_id=request_id,
            metadata={"asset_id": asset.id, "file_name": asset.file_name},
        )
        await self.session.commit()
        return await self.repo.get_agent(agent_id)

    async def rebuild_rag_index(self, user: User, agent_id: str, request_id: str) -> tuple[AgentVersion, int]:
        agent = await self.require_agent_access(user, agent_id)
        version = await self.repo.get_draft_version(agent.id)
        if version is None:
            version = max((item for item in agent.versions), key=lambda item: item.version_number)
        chunk_count = await RagIndexService(self.session).rebuild_version(version.id)
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="rag_index.rebuilt",
            entity_type="agent_version",
            entity_id=version.id,
            request_id=request_id,
            metadata={"chunk_count": chunk_count},
        )
        await self.session.commit()
        return version, chunk_count

    async def search_rag(
        self,
        user: User,
        agent_id: str,
        query: str,
        *,
        version_id: str | None = None,
        top_k: int | None = None,
        prompt_asset_ids: list[str] | None = None,
    ) -> tuple[AgentVersion, list]:
        agent = await self.require_agent_access(user, agent_id)
        version = await self._resolve_version_for_rag_search(agent, version_id)
        rewritten_query = rewrite_search_query(query).rag_query
        results = await RagIndexService(self.session).search(
            version.id,
            rewritten_query,
            top_k=top_k,
            prompt_asset_ids=prompt_asset_ids,
        )
        return version, results

    async def search_markdown_grep(
        self,
        user: User,
        agent_id: str,
        query: str,
        *,
        version_id: str | None = None,
        prompt_asset_ids: list[str] | None = None,
        context_mode: str = "section",
        match_mode: str = "any",
        context_lines: int = 4,
        max_results: int = 8,
        offset: int = 0,
    ) -> tuple[AgentVersion, list, list[str], int | None]:
        agent = await self.require_agent_access(user, agent_id)
        version = await self._resolve_version_for_rag_search(agent, version_id)
        keywords = grep_keywords(query)
        search = MarkdownContextSearchService(self.session)
        results = await search.search(
            version.id,
            keywords,
            prompt_asset_ids=prompt_asset_ids,
            context_mode=context_mode,
            match_mode=match_mode,
            context_lines=context_lines,
            max_results=max_results,
            offset=offset,
        )
        return version, results, keywords, search.next_offset

    async def create_publish_request(
        self,
        user: User,
        agent_id: str,
        request_id: str,
        release_note: str = "",
        documents: list | None = None,
        *, expected_draft_id: str | None = None, expected_published_id: str | None = None,
    ) -> PublishRequest:
        await revisions.lock_agent(self.session, agent_id)
        agent = await self.require_agent_access(user, agent_id)
        version = await self.repo.get_draft_version(agent.id)
        if version is None:
            raise ApiError("no_draft", "Agent does not have a draft to publish")
        existing = await self.session.scalar(
            select(PublishRequest).where(PublishRequest.agent_id == agent.id, PublishRequest.status == "pending")
        )
        if existing is not None:
            raise ApiError("publish_request_pending", "Agent already has a pending publish request")
        if agent.status == "archived":
            raise ApiError("invalid_state", "보관된 에이전트는 배포할 수 없습니다.", 409)
        if expected_draft_id is not None and (
            expected_draft_id != version.id or expected_published_id != agent.current_published_version_id
        ):
            raise ApiError("stale_release", "초안 또는 운영 버전이 변경됐습니다. 변경 내역을 다시 확인하세요.", 409)
        revisions.check_manifest(version, documents)
        self._require_publish_examples(version)
        version = await self._ensure_rag_tool_for_version(user, version, request_id)
        full_prompt = PromptFileService().read_version_system_prompt(version)
        guardrail = self._evaluate_system_prompt_guardrail(full_prompt)
        if guardrail is not None and guardrail.is_blocking:
            self.session.add(
                GuardrailReport(
                    target_type="agent_version",
                    target_id=version.id,
                    risk_level=guardrail.risk_level,
                    is_blocking=guardrail.is_blocking,
                    checks_json=guardrail.to_checks(),
                )
            )
            await self.session.commit()
            raise ApiError("guardrail_blocked", "Publish request blocked by guardrails", details=guardrail.to_checks())
        release_note = self._normalize_release_note(release_note)
        review_version, rag_chunk_count = await agent_versions.copy_version_for_publish_review(
            self.session, agent, version, request_id, release_note, full_prompt,
        )
        if guardrail is not None:
            self.session.add(
                GuardrailReport(
                    target_type="agent_version",
                    target_id=review_version.id,
                    risk_level=guardrail.risk_level,
                    is_blocking=guardrail.is_blocking,
                    checks_json=guardrail.to_checks(),
                )
            )
        publish_request = PublishRequest(
            agent_id=agent.id,
            agent_version_id=review_version.id,
            requested_by=user.id,
            status="pending",
        )
        self.session.add(publish_request)
        await self.session.flush()
        review_runtime_config = dict(review_version.runtime_config_json or {})
        review_runtime_config["publish_request_id"] = publish_request.id
        review_version.runtime_config_json = review_runtime_config
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="publish_request.created",
            entity_type="publish_request",
            entity_id=publish_request.id,
            request_id=request_id,
            metadata={
                "source_draft_version_id": version.id,
                "review_version_id": review_version.id,
                "previous_published_version_id": agent.current_published_version_id,
                "release_note": release_note,
                "rag_chunk_count": rag_chunk_count,
            },
        )
        await self.session.commit()
        return publish_request

    async def cancel_pending_publish_request(self, user: User, agent_id: str, request_id: str) -> None:
        await revisions.lock_agent(self.session, agent_id)
        agent = await self.require_agent_access(user, agent_id)
        publish_request = await self.session.scalar(
            select(PublishRequest).where(
                PublishRequest.agent_id == agent.id,
                PublishRequest.status == "pending",
            )
        )
        if publish_request is None:
            raise ApiError("not_found", "Pending publish request not found", status.HTTP_404_NOT_FOUND)
        if user.role != "admin" and publish_request.requested_by != user.id:
            raise ApiError("forbidden", "You cannot cancel this publish request", status.HTTP_403_FORBIDDEN)
        review_version = await self.repo.get_version(publish_request.agent_version_id)
        if review_version is None or review_version.lifecycle_status != "pending_review":
            raise ApiError("invalid_state", "Only pending review versions can be cancelled")
        before = {
            "publish_request": {
                "id": publish_request.id,
                "agent_id": publish_request.agent_id,
                "agent_version_id": publish_request.agent_version_id,
                "status": publish_request.status,
            },
            "agent": agent_versions.agent_snapshot(agent, review_version),
        }
        await self.session.execute(
            delete(AgentKnowledgeChunk).where(AgentKnowledgeChunk.agent_version_id == review_version.id)
        )
        await self.session.execute(
            delete(GuardrailReport).where(
                GuardrailReport.target_type == "agent_version",
                GuardrailReport.target_id == review_version.id,
            )
        )
        await self.session.delete(publish_request)
        await self.session.delete(review_version)
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="publish_request.cancelled",
            entity_type="publish_request",
            entity_id=publish_request.id,
            request_id=request_id,
            metadata=before,
        )
        await self.session.commit()

    async def _ensure_rag_tool_for_version(
        self,
        user: User,
        version: AgentVersion,
        request_id: str,
    ) -> AgentVersion:
        if not any(asset.usage_mode == "rag" for asset in version.prompt_assets):
            return version
        has_rag_tool = any(
            link.tool is not None and link.tool.tool_type == "rag" and link.tool.status == "active"
            for link in version.tool_links
        )
        if has_rag_tool:
            attached_grep = await ToolService(self.session).attach_tool_by_name_to_version(
                user,
                version,
                MARKDOWN_GREP_TOOL_NAME,
                request_id,
            )
            if not attached_grep:
                raise ApiError(
                    "required_document_tools_missing",
                    "RAG documents require both the active RAG and Markdown keyword search tools",
                )
            await self.session.flush()
            refreshed = await self.repo.get_draft_version(version.agent_id)
            return refreshed or version
        attached = await ToolService(self.session).attach_tool_by_name_to_version(
            user,
            version,
            RAG_TOOL_NAME,
            request_id,
        )
        if not attached:
            raise ApiError(
                "rag_tool_missing",
                "RAG documents require the active RAG search tool to be attached before publishing",
            )
        attached_grep = await ToolService(self.session).attach_tool_by_name_to_version(
            user,
            version,
            MARKDOWN_GREP_TOOL_NAME,
            request_id,
        )
        if not attached_grep:
            raise ApiError(
                "required_document_tools_missing",
                "RAG documents require both the active RAG and Markdown keyword search tools",
            )
        await self.session.flush()
        refreshed = await self.repo.get_draft_version(version.agent_id)
        return refreshed or version

    async def _attach_rag_document_tools(
        self,
        user: User,
        version: AgentVersion,
        request_id: str,
    ) -> None:
        tool_service = ToolService(self.session)
        attached_rag = await tool_service.attach_tool_by_name_to_version(user, version, RAG_TOOL_NAME, request_id)
        attached_grep = await tool_service.attach_tool_by_name_to_version(
            user,
            version,
            MARKDOWN_GREP_TOOL_NAME,
            request_id,
        )
        if not attached_rag or not attached_grep:
            raise ApiError(
                "required_document_tools_missing",
                "RAG documents require both the active RAG and Markdown keyword search tools",
            )

    async def _resolve_version_for_rag_search(
        self,
        agent: Agent,
        version_id: str | None,
    ) -> AgentVersion:
        if version_id:
            version = await self.session.get(AgentVersion, version_id)
            if version is None or version.agent_id != agent.id:
                raise ApiError("not_found", "Agent version not found", status.HTTP_404_NOT_FOUND)
            return version
        draft = await self.repo.get_draft_version(agent.id)
        if draft is not None:
            return draft
        if not agent.versions:
            raise ApiError("not_found", "Agent version not found", status.HTTP_404_NOT_FOUND)
        return max(agent.versions, key=lambda item: item.version_number)

    async def run_version_tool(self, version: AgentVersion, tool, input_message: str, agent_name: str) -> dict:
        if is_contextual_tool_type(tool.tool_type):
            payload = contextual_tool_payload(tool, input_message)
            result = await run_contextual_tool(
                self.session,
                agent_version_id=version.id,
                tool=tool,
                input_message=input_message,
                payload=payload,
            )
            return {
                "tool_id": tool.id,
                "tool_name": tool.name,
                "tool_type": tool.tool_type,
                "input": payload,
                **result,
            }
        payload = build_tool_payload(
            input_message=input_message,
            agent_name=agent_name,
            tool_name=tool.name,
            input_schema_json=tool.input_schema_json,
        )
        result = await ToolService(self.session).run_tool(
            tool,
            payload,
        )
        return {"tool_id": tool.id, "tool_name": tool.name, "tool_type": tool.tool_type, "input": payload, **result}

    async def run_agent_test(
        self,
        user: User,
        agent_id: str,
        input_message: str,
        version_id: str | None = None,
        tool_ids: list[str] | None = None,
    ) -> dict:
        agent = await self.require_agent_access(user, agent_id)
        version = await self._resolve_version_for_test(agent, version_id)
        if version is None:
            raise ApiError("not_found", "Agent version not found", status.HTTP_404_NOT_FOUND)

        active_profile, pinned = (await release_models.resolve(self.session, [version.id]))[version.id]
        runtime_model = ModelProfileService.effective_config(version, active_profile)
        if pinned:
            runtime_model["model_override_reason"] = "release_profile"
        runtime_agent = self._runtime_agent_for_test(agent, version, runtime_model)
        tool_service = ToolService(self.session)
        requested_tool_ids = (
            tool_ids if tool_ids is not None else [tool.id for tool in version.tools if tool.status == "active"]
        )
        active_tools = await tool_service.load_active_tools(
            await tool_service.with_required_document_tool_ids(version, requested_tool_ids)
        )
        prompt = PromptCompileService().compile(version, tools=active_tools)
        tool_results = []
        try:
            if active_tools:
                from sqlalchemy.ext.asyncio import async_sessionmaker

                from app.agent_runtime.worker_nodes import single_worker
                from app.schemas.runtime import RuntimeTool

                runtime_agent.update(document_settings(version))
                runtime_agent["tools"] = [
                    RuntimeTool.model_validate(tool, from_attributes=True).model_dump() for tool in active_tools
                ]
                runtime_agent["prompt_assets"] = [
                    PromptFileService().read_prompt_asset(asset) for asset in version.prompt_assets
                    if asset.usage_mode == "prompt_context"
                ]
                settings = await SystemSettingsService(self.session).get_runtime_settings()
                result = await single_worker({
                    "selected_agent_versions": [runtime_agent], "input_message": input_message,
                    "runtime_settings": settings.model_dump(), "user_id": user.id,
                    "document_session_factory": async_sessionmaker(self.session.bind, expire_on_commit=False),
                })
                output = result["final_answer"]
                tool_results = result["worker_results"][0]["tool_results"]
            else:
                output = await get_llm_client(runtime_agent).generate(
                    system_prompt=prompt, user_input=input_message, agent_name=agent.name,
                )
        except Exception as exc:
            raise ApiError(
                "agent_test_failed",
                f"모델 테스트 실행 실패: {exc}",
                status.HTTP_502_BAD_GATEWAY,
            ) from exc

        effective_model = model_config(runtime_agent)
        return {
            "output": output,
            "compiled_prompt_preview": prompt[:1200],
            "tool_results": tool_results,
            "model_config": effective_model,
            "tested_documents": [
                {
                    "file_name": a.file_name,
                    "checksum": a.checksum,
                    "usage_mode": a.usage_mode,
                    "document_meta": a.document_meta,
                }
                for a in version.prompt_assets
            ],
            "prompt_asset_count": len(version.prompt_assets),
            "tool_count": len(active_tools),
            "used_real_model": effective_model.get("model_provider") != "fake",
        }

    async def _resolve_version_for_test(
        self,
        agent: Agent,
        version_id: str | None,
    ) -> AgentVersion | None:
        if version_id:
            version = await self.repo.get_version(version_id)
            if version is None or version.agent_id != agent.id:
                raise ApiError("not_found", "Agent version not found", status.HTTP_404_NOT_FOUND)
            return version
        draft = await self.repo.get_draft_version(agent.id)
        if draft is not None:
            return draft
        if agent.current_published_version_id:
            return await self.repo.get_version(agent.current_published_version_id)
        return max(agent.versions, key=lambda item: item.version_number) if agent.versions else None

    async def archive_agent(self, user: User, agent_id: str, request_id: str) -> Agent:
        agent = await self.require_agent_access(user, agent_id)
        version = max(agent.versions, key=lambda item: item.version_number) if agent.versions else None
        before = agent_versions.agent_snapshot(agent, version)
        if agent.status == "published" and user.role != "admin":
            raise ApiError(
                "forbidden",
                "Published Hub agents must be disabled by an admin before deletion",
                status.HTTP_403_FORBIDDEN,
            )
        agent.status = "archived"
        agent.current_published_version_id = None
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="agent.archived",
            entity_type="agent",
            entity_id=agent.id,
            request_id=request_id,
            metadata={"before": before, "after": agent_versions.agent_snapshot(agent, version), "changed_fields": ["status"]},
        )
        await self.session.commit()
        return agent

    @staticmethod
    def _validate_asset_usage_mode(usage_mode: str) -> str:
        if usage_mode not in {"prompt_context", "rag", "system_prompt"}:
            raise ApiError("invalid_usage_mode", "Prompt asset usage mode is invalid")
        return usage_mode

    @staticmethod
    def _require_prompt_within_limit(content: str, max_chars: int) -> None:
        if len(content) > max_chars:
            raise ApiError("prompt_too_large", "System prompt exceeds admin character limit")

    @staticmethod
    def _validate_asset_extension(file_name: str, allowed_extensions: str) -> str:
        file_type = file_name.rsplit(".", 1)[-1].lower().lstrip(".") if "." in file_name else "txt"
        allowed = {
            item.strip().lower().lstrip(".")
            for item in allowed_extensions.split(",")
            if item.strip()
        }
        if file_type not in allowed:
            raise ApiError(
                "invalid_file_type",
                f"Allowed document types: {', '.join(sorted(allowed))}",
            )
        return file_type

    @staticmethod
    def _parse_prompt_asset_content(content: str, parse_mode: str) -> str:
        normalized = content.replace("\r\n", "\n").replace("\r", "\n")
        if parse_mode == "compact_whitespace":
            lines = [re.sub(r"[ \t]+", " ", line).strip() for line in normalized.split("\n")]
            return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
        if parse_mode == "markdown_sections":
            lines = [line.rstrip() for line in normalized.split("\n")]
            text = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
            return re.sub(r"(?m)([^\n])\n(#{1,6}\s+)", r"\1\n\n\2", text)
        return normalized.strip()

    @staticmethod
    def _require_asset_within_policy(version: AgentVersion, content: str, usage_mode: str, settings, replacing=None) -> None:
        others = [a for a in version.prompt_assets if a.id != replacing]
        if len(others) >= settings.max_prompt_assets_per_agent:
            raise ApiError("asset_limit_exceeded", "Document count exceeds admin policy")
        if usage_mode == "rag":
            rag_asset_count = sum(1 for item in others if item.usage_mode == "rag")
            if rag_asset_count >= settings.max_rag_assets_per_agent:
                raise ApiError("rag_asset_limit_exceeded", "RAG document count exceeds admin policy")
        if len(content) > settings.max_prompt_asset_chars:
            raise ApiError("asset_too_large", "Prompt asset exceeds admin character limit")
        if len(content.encode("utf-8")) > settings.max_prompt_asset_bytes:
            raise ApiError("asset_too_large", "Prompt asset exceeds admin byte limit")

    def _evaluate_system_prompt_guardrail(self, text: str):
        if not get_settings().system_prompt_guardrail_enabled:
            return None
        return self.guardrails.evaluate_text(text, target_type="system_prompt")

    def _require_system_prompt_guardrail_pass(self, text: str) -> None:
        guardrail = self._evaluate_system_prompt_guardrail(text)
        if guardrail is not None and guardrail.is_blocking:
            raise ApiError(
                "guardrail_blocked",
                "System prompt failed guardrail checks",
                details=guardrail.to_checks(),
            )

    async def _resolve_model_for_agent_write(
        self,
        _user: User,
        requested_provider: str,
        requested_model_name: str,
    ) -> tuple[str, str]:
        profiles = await ModelProfileService(self.session).list_selectable_profiles()
        if not profiles:
            return requested_provider, requested_model_name
        return await self._require_registered_model(requested_provider, requested_model_name, profiles=profiles)

    async def _require_registered_model(
        self,
        requested_provider: str,
        requested_model_name: str,
        *,
        profiles: list | None = None,
    ) -> tuple[str, str]:
        selectable = profiles if profiles is not None else await ModelProfileService(self.session).list_selectable_profiles()
        if not selectable:
            return requested_provider, requested_model_name
        for profile in selectable:
            if profile.provider == requested_provider and profile.model_name == requested_model_name:
                return profile.provider, profile.model_name
        raise ApiError(
            "invalid_model_profile",
            "Agents must use an active model registered by an admin",
        )

    @staticmethod
    def _runtime_config_with_examples(runtime_config: dict | None, example_questions: list[str]) -> dict:
        next_config = dict(runtime_config or {})
        next_config["example_questions"] = example_questions[:3]
        return next_config

    @staticmethod
    def _normalize_release_note(value: str) -> str:
        return value.strip()[:500]

    @staticmethod
    def _require_publish_examples(version: AgentVersion) -> None:
        if not version.example_questions:
            raise ApiError(
                "example_questions_required",
                "배포 요청 전 대표 예시 질문을 최소 1개 등록해야 합니다.",
            )

    @staticmethod
    def _runtime_agent_for_test(agent: Agent, version: AgentVersion, runtime_model: dict) -> dict:
        return {
            "agent_id": agent.id,
            "version_id": version.id,
            "name": agent.name,
            "system_prompt": PromptFileService().read_version_system_prompt(version),
            "prompt_assets": [],
            "model_provider": version.model_provider,
            "model_name": version.model_name,
            "temperature": version.temperature,
            "max_output_tokens": version.max_output_tokens,
            "effective_model_provider": runtime_model.get("effective_model_provider"),
            "effective_model_name": runtime_model.get("effective_model_name"),
            "effective_temperature": runtime_model.get("effective_temperature"),
            "effective_max_output_tokens": runtime_model.get("effective_max_output_tokens"),
            "effective_base_url": runtime_model.get("effective_base_url", ""),
            "effective_api_key_env_name": runtime_model.get("effective_api_key_env_name", ""),
            "effective_api_key_value": runtime_model.get("effective_api_key_value", ""),
            "runtime_model_profile_id": runtime_model.get("runtime_model_profile_id"),
            "runtime_model_profile_name": runtime_model.get("runtime_model_profile_name"),
            "model_override_applied": runtime_model.get("model_override_applied", False),
            "model_override_reason": runtime_model.get("model_override_reason", "no_active_profile"),
            "tools": [],
        }
