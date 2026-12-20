from __future__ import annotations

import hashlib
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.config import get_settings
from app.core.errors import ApiError
from app.core.security import OPERATION_ROLES
from app.models.agent import Agent, AgentVersion, PublishRequest
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.agent import AgentCreate
from app.services import agent_versions
from app.services.agent_clone_service import AgentCloneService
from app.services.audit_service import write_audit
from app.services.document_revisions import lock_agent
from app.services.guardrail_service import GuardrailService
from app.services.model_profile_service import ModelProfileService
from app.services.prompt_file_service import PromptFileService
from app.services.release_metadata import agent_identity_snapshot
from app.services.tool_service import ToolService


class PublishService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def _get_request_parts(self, request_id: str) -> tuple[PublishRequest, Agent, AgentVersion]:
        agent_id = await self.session.scalar(select(PublishRequest.agent_id).where(PublishRequest.id == request_id))
        if not agent_id:
            raise ApiError("not_found", "배포 요청이 없습니다.", 404)
        await lock_agent(self.session, agent_id)
        request = await self.session.get(PublishRequest, request_id, populate_existing=True)
        if not request or request.status != "pending":
            raise ApiError("invalid_state", "이미 처리된 요청입니다.", 409)
        agent = await self.session.get(Agent, agent_id, populate_existing=True)
        version = await self.session.get(AgentVersion, request.agent_version_id, populate_existing=True)
        if not agent or not version or version.agent_id != agent.id or version.lifecycle_status != "pending_review":
            raise ApiError("invalid_state", "검토할 버전이 변경되었습니다.", 409)
        return request, agent, version

    async def _decide(self, reviewer, request, decision, comment):
        if reviewer.id == request.requested_by:
            raise ApiError("self_review", "본인이 요청한 배포는 다른 운영자가 검토해야 합니다.", 403)
        active = await self.session.scalar(select(User.id).where(
            User.id == reviewer.id, User.role.in_(OPERATION_ROLES), User.status == "active",
        ))
        if not active:
            raise ApiError("forbidden", "활성 운영자 또는 관리자만 처리할 수 있습니다.", 403)
        result = await self.session.execute(
            update(PublishRequest).where(PublishRequest.id == request.id, PublishRequest.status == "pending")
            .values(status=decision, reviewed_by=reviewer.id, review_comment=comment, reviewed_at=datetime.now(UTC))
        )
        if result.rowcount != 1:
            raise ApiError("invalid_state", "이미 처리된 요청입니다.", 409)
        await self.session.refresh(request)

    async def queue_review(self, requester, agent, version, request_id):
        review = PublishRequest(agent_id=agent.id, agent_version_id=version.id, requested_by=requester.id)
        self.session.add(review)
        await self.session.flush()
        version.runtime_config_json = {
            **(version.runtime_config_json or {}), "publish_request_id": review.id,
            "release_status": "pending_review", "previous_published_version_id": agent.current_published_version_id,
        }
        await write_audit(
            self.session, actor_user_id=requester.id, action="publish_request.created",
            entity_type="publish_request", entity_id=review.id, request_id=request_id,
            metadata={"agent_id": agent.id, "review_version_id": version.id,
                      "release_note": version.runtime_config_json.get("release_note", "")},
        )
        return review

    async def create_official_agent(
        self,
        admin: User,
        payload: AgentCreate,
        request_id: str,
    ) -> Agent:
        if admin.role != "admin":
            raise ApiError("forbidden", "Admin role required")
        guardrail = self._evaluate_system_prompt_guardrail(payload.system_prompt)
        if guardrail is not None and guardrail.is_blocking:
            raise ApiError(
                "guardrail_blocked",
                "Official agent prompt failed guardrail checks",
                details=guardrail.to_checks(),
            )
        prompt_ref_id, prompt_path, prompt_preview = PromptFileService().write_text(
            "system_prompts", payload.system_prompt
        )
        agent = Agent(
            owner_user_id=admin.id,
            name=payload.name,
            short_description=payload.short_description,
            long_description=payload.long_description,
            visibility="private",
            status="draft",
        )
        self.session.add(agent)
        await self.session.flush()
        model_provider, model_name = await self._require_registered_model(
            payload.model_provider,
            payload.model_name,
        )
        version = AgentVersion(
            agent_id=agent.id,
            version_number=1,
            lifecycle_status="pending_review",
            system_prompt=prompt_preview,
            system_prompt_ref_id=prompt_ref_id,
            system_prompt_path=prompt_path,
            model_provider=model_provider,
            model_name=model_name,
            temperature=payload.temperature,
            max_output_tokens=payload.max_output_tokens,
            runtime_config_json={
                "example_questions": payload.example_questions[:3],
                "agent_identity": agent_identity_snapshot(agent),
                "release_note": "초기 공식 등록",
                "search_mode": payload.search_mode,
            },
        )
        self.session.add(version)
        await self.session.flush()
        if payload.tool_ids:
            await ToolService(self.session).replace_version_tools(
                admin, version, payload.tool_ids, request_id, commit=False
            )
            await self.session.flush()
        await self.queue_review(admin, agent, version, request_id)
        draft_version = await AgentCloneService(self.session).ensure_draft_from_version(
            admin,
            agent,
            version,
            request_id,
        )
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="official_agent.created",
            entity_type="agent",
            entity_id=agent.id,
            request_id=request_id,
            metadata={
                "after": self._agent_snapshot(agent, version),
                "version_id": version.id,
                "draft_version_id": draft_version.id,
                "tool_ids": payload.tool_ids,
            },
        )
        await self.session.commit()
        return agent

    async def approve_many(self, admin: User, ids: list[str], comment: str, request_id: str):
        if not 1 <= len(ids) <= 50 or len(set(ids)) != len(ids):
            raise ApiError("invalid_batch", "중복 없이 최대 50건을 선택하세요.", 422)
        try:
            approved = [await self._approve(admin, key, comment, request_id) for key in sorted(ids)]
            await self.session.commit()
            return approved
        except Exception:
            await self.session.rollback()
            raise

    async def approve(self, admin: User, publish_request_id: str, comment: str, request_id: str) -> PublishRequest:
        result = await self._approve(admin, publish_request_id, comment, request_id)
        await self.session.commit()
        return result

    async def _approve(self, admin: User, publish_request_id: str, comment: str, request_id: str) -> PublishRequest:
        if admin.role not in OPERATION_ROLES:
            raise ApiError("forbidden", "Operator role required")
        publish_request, agent, version = await self._get_request_parts(publish_request_id)
        config = version.runtime_config_json or {}
        if agent.status == "archived" or config.get("previous_published_version_id") != agent.current_published_version_id:
            raise ApiError("stale_release", "운영 버전이 변경되었습니다. 변경 사항을 확인하고 다시 요청하세요.", 409)
        if config.get("publish_request_id") != publish_request.id:
            raise ApiError("invalid_state", "요청에 연결된 검토 버전이 아닙니다.", 409)
        previous_published_version_id = agent.current_published_version_id
        before = {
            "publish_request": self._publish_request_snapshot(publish_request),
            "agent": self._agent_snapshot(agent, version),
        }
        await self._decide(admin, publish_request, "approved", comment)
        version.lifecycle_status = "published"
        version_runtime_config = dict(version.runtime_config_json or {})
        version_runtime_config["previous_published_version_id"] = (
            version_runtime_config.get("previous_published_version_id") or previous_published_version_id
        )
        version_runtime_config["publish_request_id"] = publish_request.id
        version_runtime_config["release_status"] = "published"
        version_runtime_config["published_at"] = publish_request.reviewed_at.isoformat()
        version_runtime_config["published_by_user_id"] = admin.id
        version_runtime_config["review_comment"] = comment
        version_runtime_config["agent_identity"] = version_runtime_config.get(
            "agent_identity"
        ) or agent_identity_snapshot(agent)
        version.runtime_config_json = version_runtime_config
        agent.visibility = "official"
        agent.status = "published"
        agent.current_published_version_id = version.id
        draft_version = await AgentCloneService(self.session).ensure_draft_from_version(
            admin,
            agent,
            version,
            request_id,
        )
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="publish_request.approved",
            entity_type="publish_request",
            entity_id=publish_request.id,
            request_id=request_id,
            metadata={
                "before": before,
                "after": {
                    "publish_request": self._publish_request_snapshot(publish_request),
                    "agent": self._agent_snapshot(agent, version),
                },
                "changed_fields": [
                    "status",
                    "reviewed_by",
                    "review_comment",
                    "agent.visibility",
                    "agent.status",
                    "agent.current_published_version_id",
                    "version.runtime_config_json",
                ],
                "agent_id": agent.id,
                "version_id": version.id,
                "draft_version_id": draft_version.id,
                "previous_published_version_id": previous_published_version_id,
            },
        )
        await self.session.flush()
        return publish_request

    async def reject(self, admin: User, publish_request_id: str, comment: str, request_id: str) -> PublishRequest:
        if admin.role not in OPERATION_ROLES:
            raise ApiError("forbidden", "Operator role required")
        publish_request, _agent, version = await self._get_request_parts(publish_request_id)
        before = self._publish_request_snapshot(publish_request)
        await self._decide(admin, publish_request, "rejected", comment)
        version.lifecycle_status = "rejected"
        version.runtime_config_json = {
            **version.runtime_config_json, "release_status": "rejected", "review_comment": comment,
        }
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="publish_request.rejected",
            entity_type="publish_request",
            entity_id=publish_request.id,
            request_id=request_id,
            metadata={
                "before": before,
                "after": self._publish_request_snapshot(publish_request),
                "changed_fields": ["status", "reviewed_by", "review_comment"],
            },
        )
        await self.session.commit()
        return publish_request

    async def disable_agent(self, admin: User, agent_id: str, request_id: str) -> Agent:
        if admin.role != "admin":
            raise ApiError("forbidden", "Admin role required")
        await lock_agent(self.session, agent_id)
        agent = await self.session.get(Agent, agent_id, populate_existing=True)
        if agent is None:
            raise ApiError("not_found", "Agent not found", status.HTTP_404_NOT_FOUND)
        published_version = (
            await self.session.get(AgentVersion, agent.current_published_version_id)
            if agent.current_published_version_id
            else None
        )
        before = self._agent_snapshot(agent, published_version)
        if published_version is not None:
            published_version.lifecycle_status = "disabled"
        agent.current_published_version_id = None
        has_draft = await self.session.scalar(
            select(AgentVersion.id).where(
                AgentVersion.agent_id == agent.id,
                AgentVersion.lifecycle_status == "draft",
            )
        )
        if has_draft:
            agent.visibility = "private"
            agent.status = "draft"
        else:
            agent.status = "disabled"
        await write_audit(
            self.session,
            actor_user_id=admin.id,
            action="agent.disabled",
            entity_type="agent",
            entity_id=agent.id,
            request_id=request_id,
            metadata={
                "before": before,
                "after": self._agent_snapshot(agent, published_version),
                "changed_fields": [
                    "status",
                    "visibility",
                    "current_published_version_id",
                    "published_version.lifecycle_status",
                ],
            },
        )
        await self.session.commit()
        return agent

    async def reactivate_agent(self, admin: User, agent_id: str, request_id: str) -> Agent:
        if admin.role != "admin":
            raise ApiError("forbidden", "Admin role required")
        await lock_agent(self.session, agent_id)
        agent = await self.session.get(Agent, agent_id, populate_existing=True)
        if agent is None:
            raise ApiError("not_found", "Agent not found", status.HTTP_404_NOT_FOUND)
        if agent.status == "archived":
            raise ApiError("invalid_state", "Archived agents cannot be reactivated", status.HTTP_409_CONFLICT)
        if agent.status == "published" and agent.current_published_version_id:
            return agent
        version = await self.session.scalar(
            select(AgentVersion)
            .where(
                AgentVersion.agent_id == agent.id,
                AgentVersion.lifecycle_status == "disabled",
            )
            .order_by(AgentVersion.version_number.desc())
        )
        if version is None:
            raise ApiError(
                "no_disabled_version",
                "Agent does not have a disabled Hub version to reactivate",
                status.HTTP_409_CONFLICT,
            )
        pending = await self.session.scalar(select(PublishRequest.id).where(
            PublishRequest.agent_id == agent.id, PublishRequest.status == "pending",
        ))
        if pending:
            raise ApiError("publish_request_pending", "이미 검토 중인 배포 요청이 있습니다.", 409)
        agent = await AgentRepository(self.session).get_agent(agent_id)
        version = next(v for v in agent.versions if v.id == version.id)
        review, _ = await agent_versions.copy_version_for_publish_review(
            self.session, agent, version, request_id, f"비활성 v{version.version_number} 재개 요청",
            PromptFileService().read_version_system_prompt(version),
        )
        review.runtime_config_json = {
            **review.runtime_config_json, "reactivated_from": version.id,
            "agent_identity": agent_versions.version_identity(version) or agent_identity_snapshot(agent),
        }
        await self.queue_review(admin, agent, review, request_id)
        await self.session.commit()
        return agent

    @staticmethod
    def _agent_snapshot(agent: Agent, version: AgentVersion | None) -> dict:
        return {
            "id": agent.id,
            "name": agent.name,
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
                "temperature": version.temperature,
                "max_output_tokens": version.max_output_tokens,
                "example_questions": version.example_questions,
            },
        }

    async def _require_registered_model(self, requested_provider: str, requested_model_name: str) -> tuple[str, str]:
        profiles = await ModelProfileService(self.session).list_selectable_profiles()
        if not profiles:
            return requested_provider, requested_model_name
        for profile in profiles:
            if profile.provider == requested_provider and profile.model_name == requested_model_name:
                return profile.provider, profile.model_name
        raise ApiError(
            "invalid_model_profile",
            "Official agents must use an active model registered by an admin",
        )

    @staticmethod
    def _evaluate_system_prompt_guardrail(text: str):
        if not get_settings().system_prompt_guardrail_enabled:
            return None
        return GuardrailService().evaluate_text(text, target_type="system_prompt")

    @staticmethod
    def _publish_request_snapshot(publish_request: PublishRequest) -> dict:
        return {
            "id": publish_request.id,
            "agent_id": publish_request.agent_id,
            "agent_version_id": publish_request.agent_version_id,
            "status": publish_request.status,
            "requested_by": publish_request.requested_by,
            "reviewed_by": publish_request.reviewed_by,
            "review_comment": publish_request.review_comment,
        }
