from __future__ import annotations

import hashlib

from sqlalchemy import case
from sqlalchemy import delete as sa_delete
from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.errors import ApiError
from app.models.agent import Agent, AgentVersion
from app.models.chat import ChatMessage, ChatSession
from app.models.run import AgentRun, AgentRunAgent, AgentRunStep
from app.models.tool import AgentVersionTool
from app.models.user import User, utcnow
from app.services.model_profile_service import ModelProfileService
from app.services.audit_service import write_audit
from app.services.system_settings_service import SystemSettingsService


OWNER_RUNNABLE_AGENT_STATUSES = {"draft", "published"}
OWNER_RUNNABLE_VERSION_STATUSES = {"draft", "published"}


class RunService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    @staticmethod
    def effective_execution_mode(selected_version_ids: list[str]) -> str:
        return "single_agent" if len(selected_version_ids) == 1 else "all_selected_multi_agent"

    async def create_session(self, user: User, title: str, request_id: str) -> ChatSession:
        chat_session = ChatSession(owner_user_id=user.id, title=title)
        self.session.add(chat_session)
        await self.session.flush()
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="chat_session.created",
            entity_type="chat_session",
            entity_id=chat_session.id,
            request_id=request_id,
        )
        await self.session.commit()
        return chat_session

    async def delete_session(self, user: User, session_id: str, request_id: str) -> None:
        chat_session = await self.session.get(ChatSession, session_id)
        if chat_session is None or chat_session.owner_user_id != user.id:
            raise ApiError("not_found", "Chat session not found", status.HTTP_404_NOT_FOUND)
        await self._delete_chat_sessions(user, [chat_session], request_id)
        await self.session.commit()

    async def delete_sessions(self, user: User, session_ids: list[str], request_id: str) -> list[str]:
        unique_ids = list(dict.fromkeys(session_ids))
        if not unique_ids:
            return []
        chat_sessions = list(
            (
                await self.session.scalars(
                    select(ChatSession).where(
                        ChatSession.owner_user_id == user.id,
                        ChatSession.id.in_(unique_ids),
                    )
                )
            ).all()
        )
        if not chat_sessions:
            return []
        await self._delete_chat_sessions(user, chat_sessions, request_id)
        await self.session.commit()
        return [item.id for item in chat_sessions]

    async def delete_all_sessions(self, user: User, request_id: str) -> list[str]:
        chat_sessions = list(
            (
                await self.session.scalars(
                    select(ChatSession).where(ChatSession.owner_user_id == user.id)
                )
            ).all()
        )
        if not chat_sessions:
            return []
        await self._delete_chat_sessions(user, chat_sessions, request_id)
        await self.session.commit()
        return [item.id for item in chat_sessions]

    async def _delete_chat_sessions(
        self,
        user: User,
        chat_sessions: list[ChatSession],
        request_id: str,
    ) -> None:
        session_ids = [item.id for item in chat_sessions]
        run_ids = list(
            (
                await self.session.scalars(
                    select(AgentRun.id).where(
                        AgentRun.session_id.in_(session_ids),
                        AgentRun.user_id == user.id,
                    )
                )
            ).all()
        )
        if run_ids:
            await self.session.execute(
                sa_delete(AgentRunStep).where(AgentRunStep.run_id.in_(run_ids))
            )
            await self.session.execute(
                sa_delete(AgentRunAgent).where(AgentRunAgent.run_id.in_(run_ids))
            )
            await self.session.execute(sa_delete(AgentRun).where(AgentRun.id.in_(run_ids)))
        await self.session.execute(sa_delete(ChatMessage).where(ChatMessage.session_id.in_(session_ids)))
        for chat_session in chat_sessions:
            await self.session.delete(chat_session)
            await write_audit(
                self.session,
                actor_user_id=user.id,
                action="chat_session.deleted",
                entity_type="chat_session",
                entity_id=chat_session.id,
                request_id=request_id,
            )

    async def list_latest_agent_cards_by_session_ids(
        self,
        session_ids: list[str],
        user: User | None = None,
    ) -> dict[str, list[dict]]:
        if not session_ids:
            return {}
        stmt = select(ChatSession).where(ChatSession.id.in_(session_ids))
        sessions = {item.id: item for item in (await self.session.scalars(stmt)).all()}
        result: dict[str, list[dict]] = {}
        changed = False
        for session_id in session_ids:
            chat_session = sessions.get(session_id)
            if chat_session is None:
                result[session_id] = []
                continue
            selection = await self._reconcile_chat_session_agents(
                chat_session,
                user=user,
                persist=user is not None,
            )
            changed = changed or selection["changed"]
            result[session_id] = selection["selected_agents"]
        if changed:
            await self.session.commit()
        return result

    async def get_reconciled_chat_session_agents(self, user: User, session_id: str) -> dict:
        chat_session = await self.session.get(ChatSession, session_id)
        if chat_session is None or chat_session.owner_user_id != user.id:
            raise ApiError("not_found", "Chat session not found", status.HTTP_404_NOT_FOUND)
        selection = await self._reconcile_chat_session_agents(chat_session, user=user, persist=True)
        if selection["changed"]:
            await self.session.commit()
        return {
            "selected_agents": selection["selected_agents"],
            "notices": selection["notices"],
        }

    async def _reconcile_chat_session_agents(
        self,
        chat_session: ChatSession,
        *,
        user: User | None,
        persist: bool,
    ) -> dict:
        refs = self._normalize_session_agent_refs(chat_session.selected_agent_refs)
        if not refs:
            refs = await self._latest_run_agent_refs_for_session(chat_session.id)
        next_refs, cards, notices = await self._reconcile_agent_refs(refs, user)
        changed = self._agent_refs_changed(refs, next_refs)
        if persist and changed:
            chat_session.selected_agent_refs = next_refs
        return {"selected_agents": cards, "notices": notices, "changed": persist and changed}

    async def _latest_run_agent_refs_for_session(self, session_id: str) -> list[dict]:
        run = await self.session.scalar(
            select(AgentRun)
            .where(AgentRun.session_id == session_id)
            .order_by(AgentRun.created_at.desc(), AgentRun.id.desc())
        )
        if run is None:
            return []
        link_stmt = (
            select(AgentRunAgent)
            .where(AgentRunAgent.run_id == run.id)
            .order_by(AgentRunAgent.execution_order.asc(), AgentRunAgent.id.asc())
        )
        links = list((await self.session.scalars(link_stmt)).all())
        versions = await self._load_versions_by_id([link.agent_version_id for link in links])
        refs = []
        for link in links:
            version = versions.get(link.agent_version_id)
            snapshot = link.snapshot_json or {}
            agent = version.agent if version is not None else None
            refs.append(
                {
                    "agent_id": agent.id if agent is not None else str(snapshot.get("agent_id", "")),
                    "version_id": link.agent_version_id,
                    "name": agent.name if agent is not None else str(snapshot.get("agent_name", "이전 에이전트")),
                    "source": "hub" if self._is_published_hub_version(version) else snapshot.get("source", ""),
                }
            )
        return refs

    async def list_latest_agent_cards_for_session(self, user: User, session_id: str) -> list[dict]:
        return (await self.get_reconciled_chat_session_agents(user, session_id))["selected_agents"]

    async def _reconcile_agent_refs(
        self,
        refs: list[dict],
        user: User | None,
    ) -> tuple[list[dict], list[dict], list[dict]]:
        refs = self._normalize_session_agent_refs(refs)
        if not refs:
            return [], [], []
        versions = await self._load_versions_by_id([ref["version_id"] for ref in refs])
        agent_ids = {ref["agent_id"] for ref in refs if ref.get("agent_id")}
        agent_ids.update(version.agent_id for version in versions.values())
        agents = await self._load_agents_by_id(list(agent_ids))
        current_version_ids = [
            agent.current_published_version_id
            for agent in agents.values()
            if self._is_published_hub_agent(agent) and agent.current_published_version_id
        ]
        current_versions = await self._load_versions_by_id([item for item in current_version_ids if item])

        next_refs: list[dict] = []
        cards: list[dict] = []
        notices: list[dict] = []
        seen_hub_agent_ids: set[str] = set()
        seen_version_ids: set[str] = set()

        for ref in refs:
            version = versions.get(ref["version_id"])
            agent_id = ref["agent_id"] or (version.agent_id if version is not None else "")
            agent = agents.get(agent_id) or (version.agent if version is not None else None)

            if self._is_published_hub_agent(agent):
                current_version = current_versions.get(agent.current_published_version_id or "")
                if self._is_published_hub_version(current_version):
                    if agent.id in seen_hub_agent_ids:
                        continue
                    seen_hub_agent_ids.add(agent.id)
                    next_refs.append(self._session_ref_from_version(current_version))
                    cards.append(self._agent_card_from_version(current_version))
                    if ref["version_id"] != current_version.id:
                        notices.append(self._updated_notice(ref, version, current_version))
                    continue

            if self._can_run_chat_version(version, user):
                if version.id in seen_version_ids:
                    continue
                seen_version_ids.add(version.id)
                next_refs.append(self._session_ref_from_version(version))
                cards.append(self._agent_card_from_version(version))
                continue

            notices.append(self._removed_notice(ref, version, agent))

        return next_refs, cards, notices

    async def _load_versions_by_id(self, version_ids: list[str]) -> dict[str, AgentVersion]:
        ids = [version_id for version_id in dict.fromkeys(version_ids) if version_id]
        if not ids:
            return {}
        stmt = (
            select(AgentVersion)
            .where(AgentVersion.id.in_(ids))
            .options(selectinload(AgentVersion.agent))
        )
        return {version.id: version for version in (await self.session.scalars(stmt)).all()}

    async def _load_agents_by_id(self, agent_ids: list[str]) -> dict[str, Agent]:
        ids = [agent_id for agent_id in dict.fromkeys(agent_ids) if agent_id]
        if not ids:
            return {}
        stmt = select(Agent).where(Agent.id.in_(ids))
        return {agent.id: agent for agent in (await self.session.scalars(stmt)).all()}

    async def _current_published_hub_version(self, agent: Agent | None) -> AgentVersion | None:
        if not self._is_published_hub_agent(agent) or not agent.current_published_version_id:
            return None
        versions = await self._load_versions_by_id([agent.current_published_version_id])
        version = versions.get(agent.current_published_version_id)
        return version if self._is_published_hub_version(version) else None

    @staticmethod
    def _normalize_session_agent_refs(value: object) -> list[dict]:
        if not isinstance(value, list):
            return []
        refs = []
        for item in value:
            if not isinstance(item, dict):
                continue
            version_id = str(item.get("version_id") or "").strip()
            agent_id = str(item.get("agent_id") or "").strip()
            if not version_id and not agent_id:
                continue
            refs.append(
                {
                    "agent_id": agent_id,
                    "version_id": version_id,
                    "name": str(item.get("name") or "").strip(),
                    "source": str(item.get("source") or "").strip(),
                }
            )
        return refs

    @staticmethod
    def _agent_refs_changed(left: list[dict], right: list[dict]) -> bool:
        return RunService._normalize_session_agent_refs(left) != RunService._normalize_session_agent_refs(right)

    async def resolve_published_version_ids(
        self,
        selected_agent_ids: list[str],
        selected_version_ids: list[str],
        user: User | None = None,
    ) -> list[str]:
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        requested = [*selected_agent_ids, *selected_version_ids]
        if not requested:
            raise ApiError("no_agents_selected", "Select at least one agent")
        if len(requested) != len(set(requested)):
            raise ApiError("duplicate_agents", "Duplicate agent selections are not allowed")
        if len(requested) > settings.max_selected_agents:
            raise ApiError("too_many_agents", "Too many agents selected")

        resolved: list[str] = []
        if selected_agent_ids:
            stmt = select(Agent).where(Agent.id.in_(selected_agent_ids))
            agents = {agent.id: agent for agent in (await self.session.scalars(stmt)).all()}
            for agent_id in selected_agent_ids:
                agent = agents.get(agent_id)
                if (
                    not agent
                    or agent.status != "published"
                    or agent.visibility != "official"
                    or not agent.current_published_version_id
                ):
                    raise ApiError("unpublished_agent", "Only published Hub agents can run from chat")
                resolved.append(agent.current_published_version_id)

        if selected_version_ids:
            stmt = (
                select(AgentVersion)
                .where(AgentVersion.id.in_(selected_version_ids))
                .options(selectinload(AgentVersion.agent))
            )
            versions = {version.id: version for version in (await self.session.scalars(stmt)).all()}
            for version_id in selected_version_ids:
                version = versions.get(version_id)
                if version is not None and self._is_published_hub_agent(version.agent):
                    current_version = await self._current_published_hub_version(version.agent)
                    if current_version is not None:
                        resolved.append(current_version.id)
                        continue
                if not self._can_run_chat_version(version, user):
                    raise ApiError(
                        "unpublished_agent",
                        "Only published Hub or your draft agent versions can run from chat",
                    )
                resolved.append(version.id)

        if len(resolved) != len(set(resolved)):
            raise ApiError("duplicate_agents", "Duplicate resolved agent versions are not allowed")
        return resolved

    async def create_run(
        self,
        user: User,
        session_id: str | None,
        input_message: str,
        selected_version_ids: list[str],
        execution_mode: str,
        request_id: str,
    ) -> AgentRun:
        settings = await SystemSettingsService(self.session).get_runtime_settings()
        if len(selected_version_ids) > settings.max_selected_agents:
            raise ApiError("too_many_agents", "Too many agents selected")
        chat_session: ChatSession | None = None
        if session_id is not None:
            chat_session = await self.session.get(ChatSession, session_id)
            if chat_session is None or chat_session.owner_user_id != user.id:
                raise ApiError("not_found", "Chat session not found", status.HTTP_404_NOT_FOUND)
        stmt = (
            select(AgentVersion)
            .where(AgentVersion.id.in_(selected_version_ids))
            .options(
                selectinload(AgentVersion.agent),
                selectinload(AgentVersion.tool_links).selectinload(AgentVersionTool.tool),
            )
        )
        versions = list((await self.session.scalars(stmt)).all())
        if len(versions) != len(set(selected_version_ids)):
            raise ApiError("invalid_agent_selection", "One or more agent versions were not found")
        if any(not self._can_run_chat_version(version, user) for version in versions):
            raise ApiError(
                "unpublished_agent",
                "Only published Hub or your draft agent versions can run from chat",
            )
        versions_by_id = {version.id: version for version in versions}
        active_model_profile = await ModelProfileService(self.session).get_active_profile()
        run = AgentRun(
            session_id=session_id,
            user_id=user.id,
            input_message=input_message,
            execution_mode=execution_mode,
        )
        self.session.add(run)
        await self.session.flush()
        for index, version_id in enumerate(selected_version_ids):
            version = versions_by_id[version_id]
            snapshot = self._runtime_snapshot(version, active_model_profile)
            self.session.add(
                AgentRunAgent(
                    run_id=run.id,
                    agent_version_id=version_id,
                    execution_order=index,
                    snapshot_json=snapshot,
                )
            )
        if chat_session:
            if chat_session.title in {"New chat", "MVP chat"}:
                chat_session.title = self._title_from_input(input_message)
            chat_session.selected_agent_refs = [
                self._session_ref_from_version(versions_by_id[version_id])
                for version_id in selected_version_ids
            ]
            chat_session.updated_at = utcnow()
            self.session.add(ChatMessage(session_id=session_id, role="user", content=input_message, run_id=run.id))
        await write_audit(
            self.session,
            actor_user_id=user.id,
            action="agent_run.created",
            entity_type="agent_run",
            entity_id=run.id,
            request_id=request_id,
            metadata={
                "execution_mode": execution_mode,
                "selected_agent_version_ids": selected_version_ids,
                "snapshots": [
                    self._runtime_snapshot(versions_by_id[version_id], active_model_profile)
                    for version_id in selected_version_ids
                ],
            },
        )
        await self.session.commit()
        return run

    async def create_or_get_run_session(
        self,
        user: User,
        session_id: str | None,
        request_id: str,
    ) -> ChatSession:
        if session_id:
            chat_session = await self.session.get(ChatSession, session_id)
            if chat_session is None or chat_session.owner_user_id != user.id:
                raise ApiError("not_found", "Chat session not found", status.HTTP_404_NOT_FOUND)
            return chat_session
        return await self.create_session(user, "MVP chat", request_id)

    async def list_recent_history(
        self,
        session_id: str,
        *,
        exclude_run_id: str | None,
        turns: int,
    ) -> list[dict[str, str]]:
        if turns <= 0:
            return []
        role_order = case((ChatMessage.role == "user", 0), (ChatMessage.role == "assistant", 1), else_=2)
        stmt = (
            select(ChatMessage)
            .where(ChatMessage.session_id == session_id)
            .order_by(ChatMessage.created_at.desc(), role_order.desc(), ChatMessage.id.desc())
            .limit(turns * 2)
        )
        if exclude_run_id:
            stmt = stmt.where(
                or_(ChatMessage.run_id.is_(None), ChatMessage.run_id != exclude_run_id)
            )
        messages = list((await self.session.scalars(stmt)).all())
        return [{"role": item.role, "content": item.content} for item in reversed(messages)]

    async def load_runtime_versions(self, selected_version_ids: list[str]) -> list[AgentVersion]:
        stmt = (
            select(AgentVersion)
            .where(AgentVersion.id.in_(selected_version_ids))
            .options(
                selectinload(AgentVersion.prompt_assets),
                selectinload(AgentVersion.agent),
                selectinload(AgentVersion.tool_links).selectinload(AgentVersionTool.tool),
            )
        )
        versions = list((await self.session.scalars(stmt)).unique().all())
        by_id = {version.id: version for version in versions}
        return [by_id[version_id] for version_id in selected_version_ids]

    @staticmethod
    def _runtime_snapshot(version: AgentVersion, active_model_profile=None) -> dict:
        return {
            "agent_id": version.agent_id,
            "agent_name": version.agent.name,
            "agent_visibility": version.agent.visibility,
            "agent_status": version.agent.status,
            "agent_version_id": version.id,
            "agent_version_number": version.version_number,
            "lifecycle_status": version.lifecycle_status,
            "system_prompt_ref_id": version.system_prompt_ref_id,
            "system_prompt_path": version.system_prompt_path,
            "system_prompt_sha256": hashlib.sha256(version.system_prompt.encode()).hexdigest(),
            "model_provider": version.model_provider,
            "model_name": version.model_name,
            "temperature": version.temperature,
            "max_output_tokens": version.max_output_tokens,
            "runtime_model": ModelProfileService.effective_config(version, active_model_profile),
            "tools": [
                {
                    "tool_id": link.tool.id,
                    "tool_name": link.tool.name,
                    "tool_version_number": link.tool.version_number,
                    "tool_status": link.tool.status,
                    "tool_type": link.tool.tool_type,
                    "execution_strategy": link.tool.execution_strategy,
                    "group_name": link.tool.group_name,
                    "script_sha256": hashlib.sha256(link.tool.script_code.encode()).hexdigest(),
                    "input_schema_json": link.tool.input_schema_json,
                    "package_names": link.tool.package_names,
                    "timeout_seconds": link.tool.timeout_seconds,
                }
                for link in version.tool_links
                if link.tool is not None
            ],
        }

    @staticmethod
    def _session_ref_from_version(version: AgentVersion) -> dict:
        return {
            "agent_id": version.agent_id,
            "version_id": version.id,
            "name": version.agent.name if version.agent is not None else "",
            "source": "hub" if RunService._is_published_hub_version(version) else "mine",
        }

    @staticmethod
    def _agent_card_from_version(version: AgentVersion) -> dict:
        agent = version.agent
        return {
            "agent_id": agent.id,
            "version_id": version.id,
            "name": agent.name,
            "short_description": agent.short_description,
            "long_description": agent.long_description,
            "creator_department": None,
            "version_number": version.version_number,
            "model_name": version.model_name,
            "usage_count": 0,
            "published_at": None,
            "source": "hub" if RunService._is_published_hub_version(version) else "mine",
            "lifecycle_status": version.lifecycle_status,
            "visibility": agent.visibility,
            "status": agent.status,
        }

    @staticmethod
    def _updated_notice(
        ref: dict,
        previous_version: AgentVersion | None,
        current_version: AgentVersion,
    ) -> dict:
        name = current_version.agent.name if current_version.agent is not None else ref.get("name") or "에이전트"
        previous_number = (
            previous_version.version_number
            if previous_version is not None
            else ref.get("version_number")
        )
        version_label = (
            f"v{previous_number} -> v{current_version.version_number}"
            if previous_number
            else f"v{current_version.version_number}"
        )
        return {
            "type": "updated",
            "agent_id": current_version.agent_id,
            "previous_version_id": ref.get("version_id") or None,
            "current_version_id": current_version.id,
            "name": name,
            "message": f"{name}: {version_label} 최신 버전으로 전환했습니다.",
        }

    @staticmethod
    def _removed_notice(ref: dict, version: AgentVersion | None, agent: Agent | None) -> dict:
        name = (
            agent.name
            if agent is not None
            else version.agent.name
            if version is not None and version.agent is not None
            else ref.get("name")
            or "이전 에이전트"
        )
        agent_id = (
            agent.id
            if agent is not None
            else version.agent_id
            if version is not None
            else ref.get("agent_id")
        )
        return {
            "type": "removed",
            "agent_id": agent_id or None,
            "previous_version_id": ref.get("version_id") or (version.id if version is not None else None),
            "current_version_id": None,
            "name": name,
            "message": f"{name}: 더 이상 사용할 수 없어 이 대화 선택에서 제거했습니다.",
        }

    @staticmethod
    def _agent_card_from_run_link(link: AgentRunAgent, version: AgentVersion | None) -> dict:
        snapshot = link.snapshot_json or {}
        agent = version.agent if version is not None else None
        return {
            "agent_id": agent.id if agent is not None else snapshot.get("agent_id", link.agent_version_id),
            "version_id": link.agent_version_id,
            "name": agent.name if agent is not None else snapshot.get("agent_name", "이전 에이전트"),
            "short_description": (
                agent.short_description if agent is not None else "이 대화에서 사용된 에이전트"
            ),
            "long_description": agent.long_description if agent is not None else "",
            "creator_department": None,
            "version_number": (
                version.version_number if version is not None else snapshot.get("agent_version_number", 1)
            ),
            "model_name": version.model_name if version is not None else snapshot.get("model_name", ""),
            "usage_count": 0,
            "published_at": None,
            "source": (
                "hub"
                if RunService._is_published_hub_version(version)
                else "mine"
            )
            if version is not None
            else snapshot.get("source"),
            "lifecycle_status": (
                version.lifecycle_status if version is not None else snapshot.get("lifecycle_status")
            ),
            "visibility": agent.visibility if agent is not None else snapshot.get("agent_visibility"),
            "status": agent.status if agent is not None else snapshot.get("agent_status"),
        }

    @staticmethod
    def _can_restore_chat_agent(version: AgentVersion | None, user: User | None = None) -> bool:
        return RunService._can_run_chat_version(version, user)

    @staticmethod
    def _can_run_chat_version(version: AgentVersion | None, user: User | None = None) -> bool:
        if version is None or version.agent is None:
            return False
        if RunService._is_published_hub_version(version):
            return True
        return RunService._is_owner_draft_version(version, user)

    @staticmethod
    def _is_published_hub_version(version: AgentVersion | None) -> bool:
        if version is None or version.agent is None:
            return False
        return (
            version.lifecycle_status == "published"
            and RunService._is_published_hub_agent(version.agent)
        )

    @staticmethod
    def _is_published_hub_agent(agent: Agent | None) -> bool:
        return (
            agent is not None
            and agent.status == "published"
            and agent.visibility == "official"
        )

    @staticmethod
    def _is_owner_draft_version(version: AgentVersion, user: User | None = None) -> bool:
        if user is None:
            return False
        if version.agent.owner_user_id != user.id:
            return False
        if version.lifecycle_status not in OWNER_RUNNABLE_VERSION_STATUSES:
            return False
        if version.lifecycle_status == "draft":
            return version.agent.status != "archived"
        return version.agent.status in OWNER_RUNNABLE_AGENT_STATUSES

    @staticmethod
    def _title_from_input(input_message: str) -> str:
        title = " ".join(input_message.strip().split())
        if not title:
            return "New chat"
        return title[:48]
