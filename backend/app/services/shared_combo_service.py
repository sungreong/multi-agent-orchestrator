from __future__ import annotations

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette import status

from app.core.errors import ApiError
from app.models.agent import Agent, AgentVersion
from app.models.shared_combo import SharedCombo, SharedComboRecipient
from app.models.user import User
from app.schemas.shared_combo import (
    MAX_RECIPIENTS,
    SharedComboCreate,
    SharedComboItemRead,
    SharedComboRead,
    SharedComboRecipientRead,
    SharedComboShare,
)
from app.services.run_service import RunService

MAX_SERVER_COMBOS_PER_OWNER = 20


def normalize_department(value: str | None) -> str | None:
    key = " ".join((value or "").split()).casefold()
    return key or None


def _not_found() -> ApiError:
    return ApiError("not_found", "Shared combo not found", status.HTTP_404_NOT_FOUND)


class SharedComboService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # ---- 조회 -------------------------------------------------------------

    async def list_for_user(self, user: User) -> list[SharedComboRead]:
        stmt = (
            select(SharedCombo)
            .options(selectinload(SharedCombo.recipients))
            .where(SharedCombo.owner_user_id == user.id)
            .order_by(SharedCombo.updated_at.desc())
        )
        owned = list((await self.session.scalars(stmt)).all())
        received = await self._received_combos(user)
        combos = owned + received
        return await self._read_many(combos, user)

    async def _received_combos(self, user: User) -> list[SharedCombo]:
        conditions = [SharedComboRecipient.recipient_user_id == user.id]
        department_key = normalize_department(user.department)
        if department_key:
            conditions.append(SharedComboRecipient.department_key == department_key)
        stmt = (
            select(SharedCombo)
            .join(SharedComboRecipient, SharedComboRecipient.combo_id == SharedCombo.id)
            .join(User, User.id == SharedCombo.owner_user_id)
            .options(selectinload(SharedCombo.recipients))
            .where(
                or_(*conditions),
                SharedCombo.scope == "team",
                SharedCombo.owner_user_id != user.id,
                User.status == "active",  # 비활성 소유자의 공유는 수신자에게 숨긴다.
            )
            .order_by(SharedCombo.updated_at.desc())
        )
        return list((await self.session.scalars(stmt)).unique().all())

    async def _load_users(self, user_ids: set[str]) -> dict[str, User]:
        if not user_ids:
            return {}
        rows = await self.session.scalars(select(User).where(User.id.in_(user_ids)))
        return {row.id: row for row in rows.all()}

    # ---- 생성/공유/삭제 ---------------------------------------------------

    async def create(self, user: User, payload: SharedComboCreate) -> SharedComboRead:
        name = payload.name.strip()
        if not name:
            raise ApiError("invalid_name", "조합 이름을 입력하세요.", status.HTTP_422_UNPROCESSABLE_CONTENT)
        version_ids = list(dict.fromkeys(payload.version_ids))
        count = await self.session.scalar(
            select(func.count(SharedCombo.id)).where(SharedCombo.owner_user_id == user.id)
        )
        if int(count or 0) >= MAX_SERVER_COMBOS_PER_OWNER:
            raise ApiError(
                "combo_limit",
                f"조합은 최대 {MAX_SERVER_COMBOS_PER_OWNER}개까지 저장할 수 있어요.",
                status.HTTP_409_CONFLICT,
            )
        versions = await self._load_versions(version_ids)
        items: list[dict[str, str]] = []
        for version_id in version_ids:
            version = versions.get(version_id)
            if version is None or not RunService._can_run_chat_version(version, user):
                raise ApiError(
                    "agent_unavailable",
                    "사용할 수 없는 에이전트가 포함되어 있어요.",
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                )
            items.append({"agent_id": version.agent_id, "version_id": version.id})
        combo = SharedCombo(owner_user_id=user.id, name=name, scope="personal", items_json=items, recipients=[]
        )
        self.session.add(combo)
        await self.session.flush()
        if payload.share is not None and self._has_targets(payload.share):
            await self._apply_share(combo, user, payload.share, versions)
        await self.session.commit()
        return await self._reload_read(combo.id, user)

    async def update_share(self, user: User, combo_id: str, share: SharedComboShare) -> SharedComboRead:
        combo = await self._get_owned(user, combo_id)
        versions = await self._load_versions([item["version_id"] for item in combo.items_json])
        await self._apply_share(combo, user, share, versions)
        await self.session.commit()
        return await self._reload_read(combo.id, user)

    async def delete(self, user: User, combo_id: str) -> None:
        combo = await self._get_owned(user, combo_id)
        await self.session.delete(combo)  # 수신자 행은 cascade 로 함께 삭제되어 공유가 즉시 해제된다.
        await self.session.commit()

    async def leave(self, user: User, combo_id: str) -> None:
        """수신자가 자신에게 공유된 조합을 목록에서 제거한다. 부서 공유는 개별 제거할 수 없다."""
        combo = await self.session.get(SharedCombo, combo_id, options=[selectinload(SharedCombo.recipients)])
        if combo is None or combo.owner_user_id == user.id:
            raise _not_found()
        own = [row for row in combo.recipients if row.recipient_user_id == user.id]
        if not own:
            if self._is_department_recipient(combo, user):
                raise ApiError(
                    "department_share",
                    "부서 공유 조합은 개별로 제거할 수 없어요. 소유자에게 공유 해제를 요청하세요.",
                    status.HTTP_409_CONFLICT,
                )
            raise _not_found()
        for row in own:
            combo.recipients.remove(row)
        await self.session.flush()
        remaining = await self.session.scalar(
            select(func.count(SharedComboRecipient.id)).where(SharedComboRecipient.combo_id == combo.id)
        )
        if not remaining:
            combo.scope = "personal"
        await self.session.commit()

    async def _get_owned(self, user: User, combo_id: str) -> SharedCombo:
        combo = await self.session.get(SharedCombo, combo_id, options=[selectinload(SharedCombo.recipients)])
        if combo is None or combo.owner_user_id != user.id:
            raise _not_found()
        return combo

    @staticmethod
    def _has_targets(share: SharedComboShare) -> bool:
        return bool(share.share_department or [email for email in share.recipient_emails if email.strip()])

    async def _apply_share(
        self,
        combo: SharedCombo,
        owner: User,
        share: SharedComboShare,
        versions: dict[str, AgentVersion],
    ) -> None:
        emails = list(dict.fromkeys(email.strip().lower() for email in share.recipient_emails if email.strip()))
        if len(emails) > MAX_RECIPIENTS:
            raise ApiError(
                "too_many_recipients",
                f"수신자는 최대 {MAX_RECIPIENTS}명까지 지정할 수 있어요.",
                status.HTTP_422_UNPROCESSABLE_CONTENT,
            )
        department_key = None
        if share.share_department:
            department_key = normalize_department(owner.department)
            if department_key is None:
                raise ApiError(
                    "department_unavailable",
                    "관리자가 지정한 부서 정보가 없어 부서 공유를 사용할 수 없어요. 수신자 이메일을 지정하세요.",
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                )
        recipients = await self._resolve_emails(owner, emails)

        if recipients or department_key:
            # 비공개/초안 에이전트는 팀에 공유할 수 없다. 게시된 공식 버전만 허용한다.
            for item in combo.items_json:
                version = versions.get(item["version_id"])
                if version is None or not RunService._is_published_hub_version(version):
                    raise ApiError(
                        "private_agent",
                        "게시되지 않은 에이전트가 포함된 조합은 공유할 수 없어요.",
                        status.HTTP_422_UNPROCESSABLE_CONTENT,
                    )

        combo.recipients.clear()
        await self.session.flush()
        for recipient in recipients:
            combo.recipients.append(SharedComboRecipient(recipient_user_id=recipient.id))
        if department_key:
            combo.recipients.append(SharedComboRecipient(department_key=department_key))
        combo.scope = "team" if combo.recipients else "personal"
        await self.session.flush()

    async def _resolve_emails(self, owner: User, emails: list[str]) -> list[User]:
        if not emails:
            return []
        rows = await self.session.scalars(
            select(User).where(func.lower(User.email).in_(emails), User.status == "active")
        )
        found = {row.email.lower(): row for row in rows.all()}
        missing = [email for email in emails if email not in found and email != owner.email.lower()]
        if missing:
            raise ApiError(
                "recipient_not_found",
                "등록되지 않았거나 사용할 수 없는 이메일이 있어요: " + ", ".join(missing),
                status.HTTP_422_UNPROCESSABLE_CONTENT,
            )
        return [row for email, row in found.items() if row.id != owner.id]

    # ---- 해석(권한 적용) --------------------------------------------------

    async def _load_versions(self, version_ids: list[str]) -> dict[str, AgentVersion]:
        if not version_ids:
            return {}
        rows = await self.session.scalars(
            select(AgentVersion)
            .where(AgentVersion.id.in_(version_ids))
            .options(selectinload(AgentVersion.agent))
        )
        return {row.id: row for row in rows.all()}

    async def _load_agents(self, agent_ids: list[str]) -> dict[str, Agent]:
        if not agent_ids:
            return {}
        rows = await self.session.scalars(select(Agent).where(Agent.id.in_(agent_ids)))
        return {row.id: row for row in rows.all()}

    async def _read_many(self, combos: list[SharedCombo], viewer: User) -> list[SharedComboRead]:
        user_ids = {combo.owner_user_id for combo in combos}
        user_ids.update(
            row.recipient_user_id for combo in combos if combo.owner_user_id == viewer.id
            for row in combo.recipients if row.recipient_user_id
        )
        users = await self._load_users(user_ids)
        stored = [item for combo in combos for item in (combo.items_json or []) if isinstance(item, dict)]
        agents = await self._load_agents(list({str(item.get("agent_id")) for item in stored}))
        version_ids = {str(item.get("version_id")) for item in stored}
        version_ids.update(a.current_published_version_id for a in agents.values() if a.current_published_version_id)
        versions = await self._load_versions(list(version_ids))
        return [self._to_read(combo, viewer, users, agents, versions) for combo in combos]

    def resolve_items(self, combo, viewer, agents, versions) -> list[SharedComboItemRead]:
        stored = [item for item in (combo.items_json or []) if isinstance(item, dict)]
        result: list[SharedComboItemRead] = []
        for item in stored:
            version = versions.get(str(item.get("version_id")))
            if version is not None and RunService._can_run_chat_version(version, viewer):
                result.append(self._item(version, "available"))
                continue
            agent = agents.get(str(item.get("agent_id")))
            replacement = versions.get(agent.current_published_version_id) if agent else None
            if replacement is not None and RunService._is_published_hub_version(replacement):
                result.append(self._item(replacement, "updated", "새 게시 버전으로 바뀌었어요."))
                continue
            owner_sees_name = agent is not None and agent.owner_user_id == viewer.id
            result.append(
                SharedComboItemRead(
                    agent_id=agent.id if owner_sees_name and agent else None,
                    name=agent.name if owner_sees_name and agent else None,
                    status="unavailable",
                    note="사용할 수 없는 에이전트예요.",
                )
            )
        return result

    @staticmethod
    def _item(version: AgentVersion, state: str, note: str = "") -> SharedComboItemRead:
        return SharedComboItemRead(
            agent_id=version.agent_id,
            version_id=version.id,
            name=version.agent.name,
            version_number=version.version_number,
            status=state,  # type: ignore[arg-type]
            note=note,
        )

    @staticmethod
    def _is_department_recipient(combo: SharedCombo, user: User) -> bool:
        key = normalize_department(user.department)
        return bool(key) and any(row.department_key == key for row in combo.recipients)

    async def _reload_read(self, combo_id: str, user: User) -> SharedComboRead:
        combo = await self._get_owned(user, combo_id)
        return (await self._read_many([combo], user))[0]

    def _to_read(self, combo: SharedCombo, viewer: User, users, agents, versions) -> SharedComboRead:
        is_owner = combo.owner_user_id == viewer.id
        owner = users.get(combo.owner_user_id)
        items = self.resolve_items(combo, viewer, agents, versions)
        recipients: list[SharedComboRecipientRead] = []
        department: str | None = None
        if is_owner:
            recipients = [
                SharedComboRecipientRead(
                    user_id=target.id,
                    email=target.email,
                    display_name=target.display_name,
                    status=target.status,
                )
                for row in combo.recipients
                if row.recipient_user_id and (target := users.get(row.recipient_user_id)) is not None
            ]
            department = next((row.department_key for row in combo.recipients if row.department_key), None)
        return SharedComboRead(
            id=combo.id,
            name=combo.name,
            scope=combo.scope,  # type: ignore[arg-type]
            is_owner=is_owner,
            owner_display_name=owner.display_name if owner else "",
            items=items,
            available_count=sum(1 for item in items if item.status != "unavailable"),
            recipients=recipients,
            shared_with_department=department,
            created_at=combo.created_at,
            updated_at=combo.updated_at,
        )
