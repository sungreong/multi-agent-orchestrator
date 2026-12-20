from __future__ import annotations

import hashlib

from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.errors import ApiError
from app.models.agent import Agent, AgentVersion, PromptAsset
from app.models.tool import AgentVersionTool
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCloneRequest, AgentDraftFromVersionRequest
from app.services.audit_service import write_audit
from app.services.builtin_tools import CONTEXTUAL_TOOL_TYPES
from app.services.document_revisions import original_text
from app.services.prompt_file_service import PromptFileService
from app.services.rag_service import RagIndexService


class AgentCloneService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.repo = AgentRepository(session)

    async def clone_agent(
        self,
        user: User,
        source_agent_id: str,
        payload: AgentCloneRequest,
        request_id: str,
    ) -> Agent:
        source_agent = await self._require_clone_source(user, source_agent_id)
        source_version = self._resolve_source_version(source_agent, payload.source_version_id)
        files = PromptFileService()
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
        cloned_agent = Agent(
            owner_user_id=user.id,
            name=self._clone_name(source_agent, payload.name),
            short_description=source_agent.short_description,
            long_description=source_agent.long_description,
            visibility="private",
            status="draft",
        )
        self.session.add(cloned_agent)
        await self.session.flush()

        runtime_config = self._runtime_config_for_clone(source_version.runtime_config_json, payload.include_documents)
        cloned_version = AgentVersion(
            agent_id=cloned_agent.id,
            version_number=1,
            lifecycle_status="draft",
            system_prompt=prompt_preview,
            system_prompt_ref_id=prompt_ref_id,
            system_prompt_path=prompt_path,
            model_provider=source_version.model_provider,
            model_name=source_version.model_name,
            temperature=source_version.temperature,
            max_output_tokens=source_version.max_output_tokens,
            runtime_config_json=runtime_config,
        )
        self.session.add(cloned_version)
        await self.session.flush()

        asset_id_map, rag_chunk_count = await self._clone_assets(
            files,
            source_version,
            cloned_version,
            include_documents=payload.include_documents,
        )
        system_asset_id = runtime_config.get("system_prompt_asset_id")
        if isinstance(system_asset_id, str) and system_asset_id in asset_id_map:
            runtime_config["system_prompt_asset_id"] = asset_id_map[system_asset_id]
            cloned_version.runtime_config_json = runtime_config

        cloned_tool_count = self._clone_tools(
            source_version,
            cloned_version,
            include_document_tools=payload.include_documents,
        )
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="agent.cloned",
            entity_type="agent",
            entity_id=cloned_agent.id,
            request_id=request_id,
            metadata={
                "source_agent_id": source_agent.id,
                "source_version_id": source_version.id,
                "include_documents": payload.include_documents,
                "asset_count": len(asset_id_map),
                "rag_chunk_count": rag_chunk_count,
                "tool_count": cloned_tool_count,
            },
        )
        await self.session.commit()
        return await self.repo.get_agent(cloned_agent.id) or cloned_agent

    async def create_draft_from_version(
        self,
        user: User,
        source_agent_id: str,
        payload: AgentDraftFromVersionRequest,
        request_id: str,
    ) -> Agent:
        source_agent = await self._require_managed_source(user, source_agent_id)
        existing_draft = self._latest_draft(source_agent.versions)
        if existing_draft is not None:
            return await self.repo.get_agent(source_agent.id) or source_agent

        source_version = self._resolve_source_version(source_agent, payload.source_version_id)
        await self.ensure_draft_from_version(user, source_agent, source_version, request_id)
        await self.session.commit()
        return await self.repo.get_agent(source_agent.id) or source_agent

    async def ensure_draft_from_version(
        self,
        user: User,
        source_agent: Agent,
        source_version: AgentVersion,
        request_id: str,
    ) -> AgentVersion:
        loaded_agent = await self.repo.get_agent(source_agent.id) or source_agent
        existing_draft = self._latest_draft(loaded_agent.versions)
        if existing_draft is not None:
            return existing_draft

        loaded_source_version = next(
            (version for version in loaded_agent.versions if version.id == source_version.id),
            source_version,
        )
        draft_version, asset_id_map, rag_chunk_count, tool_count = await self._create_draft_copy(
            loaded_agent,
            loaded_source_version,
        )
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="agent.management_draft_created",
            entity_type="agent",
            entity_id=loaded_agent.id,
            request_id=request_id,
            metadata={
                "source_version_id": loaded_source_version.id,
                "draft_version_id": draft_version.id,
                "asset_count": len(asset_id_map),
                "rag_chunk_count": rag_chunk_count,
                "tool_count": tool_count,
            },
        )
        return draft_version

    async def _create_draft_copy(
        self,
        source_agent: Agent,
        source_version: AgentVersion,
    ) -> tuple[AgentVersion, dict[str, str], int, int]:
        files = PromptFileService()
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
        existing_versions = source_agent.versions
        draft_version = AgentVersion(
            agent_id=source_agent.id,
            version_number=max((version.version_number for version in existing_versions), default=0) + 1,
            lifecycle_status="draft",
            system_prompt=prompt_preview,
            system_prompt_ref_id=prompt_ref_id,
            system_prompt_path=prompt_path,
            model_provider=source_version.model_provider,
            model_name=source_version.model_name,
            temperature=source_version.temperature,
            max_output_tokens=source_version.max_output_tokens,
            runtime_config_json=self._runtime_config_for_clone(
                source_version.runtime_config_json,
                include_documents=True,
            ),
        )
        self.session.add(draft_version)
        await self.session.flush()

        asset_id_map, rag_chunk_count = await self._clone_assets(
            files,
            source_version,
            draft_version,
            include_documents=True,
        )
        runtime_config = dict(draft_version.runtime_config_json or {})
        system_asset_id = runtime_config.get("system_prompt_asset_id")
        if isinstance(system_asset_id, str) and system_asset_id in asset_id_map:
            runtime_config["system_prompt_asset_id"] = asset_id_map[system_asset_id]
            draft_version.runtime_config_json = runtime_config

        tool_count = self._clone_tools(source_version, draft_version, include_document_tools=True)
        return draft_version, asset_id_map, rag_chunk_count, tool_count

    async def _require_clone_source(self, user: User, agent_id: str) -> Agent:
        agent = await self.repo.get_agent(agent_id)
        if agent is None:
            raise ApiError("not_found", "Agent not found", status.HTTP_404_NOT_FOUND)
        if user.role == "admin" or agent.owner_user_id == user.id:
            return agent
        if agent.visibility == "official" and agent.status == "published":
            return agent
        raise ApiError("forbidden", "You cannot clone this agent", status.HTTP_403_FORBIDDEN)

    async def _require_managed_source(self, user: User, agent_id: str) -> Agent:
        agent = await self.repo.get_agent(agent_id)
        if agent is None:
            raise ApiError("not_found", "Agent not found", status.HTTP_404_NOT_FOUND)
        if user.role == "admin" or agent.owner_user_id == user.id:
            return agent
        raise ApiError("forbidden", "You cannot create a draft for this agent", status.HTTP_403_FORBIDDEN)

    @staticmethod
    def _resolve_source_version(agent: Agent, version_id: str | None) -> AgentVersion:
        if version_id:
            version = next((item for item in agent.versions if item.id == version_id), None)
            if version is None:
                raise ApiError("not_found", "Agent version not found", status.HTTP_404_NOT_FOUND)
            return version
        draft = AgentCloneService._latest_draft(agent.versions)
        if draft is not None:
            return draft
        if agent.current_published_version_id:
            published = next(
                (item for item in agent.versions if item.id == agent.current_published_version_id),
                None,
            )
            if published is not None:
                return published
        if not agent.versions:
            raise ApiError("not_found", "Agent version not found", status.HTTP_404_NOT_FOUND)
        return max(agent.versions, key=lambda item: item.version_number)

    @staticmethod
    def _latest_draft(versions: list[AgentVersion]) -> AgentVersion | None:
        return max(
            (version for version in versions if version.lifecycle_status == "draft"),
            key=lambda item: item.version_number,
            default=None,
        )

    @staticmethod
    def _clone_name(agent: Agent, requested_name: str | None) -> str:
        name = (requested_name or "").strip()
        if name:
            return name
        suffix = " 복제본"
        return f"{agent.name[:255 - len(suffix)]}{suffix}"

    @staticmethod
    def _runtime_config_for_clone(runtime_config: dict | None, include_documents: bool) -> dict:
        cloned = dict(runtime_config or {})
        cloned.pop("source_draft_version_id", None)
        cloned.pop("build_request_id", None)
        if not include_documents:
            cloned.pop("system_prompt_asset_id", None)
        return cloned

    async def _clone_assets(
        self,
        files: PromptFileService,
        source_version: AgentVersion,
        cloned_version: AgentVersion,
        *,
        include_documents: bool,
    ) -> tuple[dict[str, str], int]:
        if not include_documents:
            return {}, 0
        asset_id_map: dict[str, str] = {}
        rag_index = RagIndexService(self.session)
        rag_chunk_count = 0
        for asset in sorted(source_version.prompt_assets, key=lambda item: item.sort_order):
            content = original_text(asset)
            content_ref_id, content_path, content_preview = files.write_text(
                "prompt_assets",
                content,
                asset.file_type,
            )
            cloned_asset = PromptAsset(
                agent_version_id=cloned_version.id,
                file_name=asset.file_name,
                file_type=asset.file_type,
                source_type=asset.source_type,
                usage_mode=asset.usage_mode,
                content_text=content_preview,
                content_ref_id=content_ref_id,
                content_path=content_path,
                document_meta=dict(asset.document_meta or {}),
                checksum=hashlib.sha256(content.encode()).hexdigest(),
                file_size=len(content.encode()),
                sort_order=asset.sort_order,
            )
            self.session.add(cloned_asset)
            await self.session.flush()
            asset_id_map[asset.id] = cloned_asset.id
            rag_chunk_count += await rag_index.index_asset(cloned_asset)
        return asset_id_map, rag_chunk_count

    def _clone_tools(
        self,
        source_version: AgentVersion,
        cloned_version: AgentVersion,
        *,
        include_document_tools: bool,
    ) -> int:
        count = 0
        for link in sorted(source_version.tool_links, key=lambda item: item.sort_order):
            if not link.tool_id:
                continue
            if not include_document_tools and link.tool and link.tool.tool_type in CONTEXTUAL_TOOL_TYPES:
                continue
            self.session.add(
                AgentVersionTool(
                    agent_version_id=cloned_version.id,
                    tool_id=link.tool_id,
                    sort_order=count,
                )
            )
            count += 1
        return count
