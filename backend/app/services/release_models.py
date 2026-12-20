from uuid import uuid4

from pydantic import BaseModel, Field
from sqlalchemy import select

from app.core.errors import ApiError
from app.models.agent import Agent
from app.models.model_profile import ModelProfile
from app.models.system_setting import SystemSetting
from app.services.audit_service import write_audit
from app.services.model_profile_service import ModelProfileService

PREFIX = "release_model:"


class Change(BaseModel):
    versions: dict[str, str | None] = Field(min_length=1, max_length=50)
    profile_id: str | None
    provider: str | None = None
    model_name: str | None = None


async def current_pins(session, ids=None):
    if ids is None:
        ids = await session.scalars(select(Agent.current_published_version_id).where(Agent.status == "published"))
    keys = [PREFIX + key for key in ids if key]
    if not keys:
        return {}
    rows = await session.scalars(select(SystemSetting).where(SystemSetting.key.in_(keys)))
    return {row.key[len(PREFIX):]: row.value_json for row in rows}


def usable(profile):
    return profile and profile.model_type == "chat" and profile.status == "active"


async def change(session, admin, payload, request_id):
    if admin.role != "admin":
        raise ApiError("forbidden", "관리자 권한이 필요합니다.", 403)
    ids = sorted(payload.versions)
    locked = await session.scalars(
        select(Agent.current_published_version_id)
        .where(Agent.status == "published", Agent.current_published_version_id.in_(ids))
        .order_by(Agent.id).with_for_update()
    )
    if set(locked) != set(ids):
        raise ApiError("release_changed", "게시 버전이 변경되었습니다. 다시 선택하세요.", 409)
    target = {}
    if payload.profile_id is not None:
        profile = await session.get(ModelProfile, payload.profile_id, with_for_update=True)
        if not usable(profile) or (profile.provider, profile.model_name) != (payload.provider, payload.model_name):
            raise ApiError("profile_changed", "선택한 모델을 사용할 수 없습니다.", 409)
        target = {"profile_id": profile.id, "provider": profile.provider, "model_name": profile.model_name}
    before = await current_pins(session, ids)
    if any(before.get(key, {}).get("revision") != payload.versions[key] for key in ids):
        raise ApiError("model_changed", "다른 관리자가 모델을 변경했습니다. 새로고침하세요.", 409)
    for key in ids:
        row = await session.get(SystemSetting, PREFIX + key)
        if row is None:
            row = SystemSetting(key=PREFIX + key)
            session.add(row)
        row.value_json = dict(target, revision=str(uuid4()))
        row.updated_by_user_id = admin.id
        await write_audit(session, actor_user_id=admin.id, action="release.model_changed",
                          entity_type="agent_version", entity_id=key, request_id=request_id,
                          metadata={"before": before.get(key), "after": row.value_json})
    await session.commit()


async def resolve(session, ids):
    pins = await current_pins(session, ids)
    default = await ModelProfileService(session).get_active_profile()
    targets = {pin["profile_id"] for pin in pins.values() if pin.get("profile_id")}
    profiles = {}
    if targets:
        rows = await session.scalars(select(ModelProfile).where(ModelProfile.id.in_(targets)))
        profiles = {row.id: row for row in rows}
    result = {}
    for key in ids:
        pin = pins.get(key, {})
        if not pin.get("profile_id"):
            result[key] = (default, False)
            continue
        profile = profiles.get(pin["profile_id"])
        if not usable(profile) or (profile.provider, profile.model_name) != (pin["provider"], pin["model_name"]):
            raise ApiError("profile_changed", "고정 모델을 사용할 수 없습니다. 관리자에게 교체를 요청하세요.", 409)
        result[key] = (profile, True)
    return result
