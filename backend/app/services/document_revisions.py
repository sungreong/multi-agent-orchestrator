"""Append-only document history. File references always point to immutable text blobs."""

import hashlib
import unicodedata

from sqlalchemy import select

from app.core.errors import ApiError
from app.models.agent import Agent, DocumentRevision, PromptAsset
from app.models.user import utcnow
from app.schemas.agent import DocumentLabels
from app.services.audit_service import write_audit
from app.services.prompt_file_service import PromptFileService
from app.services.rag_service import RagIndexService
from app.services.system_settings_service import SystemSettingsService


def document_key(name):
    return unicodedata.normalize("NFC", name.strip()).casefold()


async def lock_agent(session, agent_id):
    await session.scalar(select(Agent.id).where(Agent.id == agent_id).with_for_update())


async def draft_for_write(service, user, agent_id, expected_id=None):
    await lock_agent(service.session, agent_id)
    agent = await service.require_agent_access(user, agent_id)
    draft = await service.repo.get_draft_version(agent_id)
    if not draft or agent.status == "archived" or (expected_id and draft.id != expected_id):
        raise ApiError("no_draft", "수정 가능한 초안을 다시 열어 주세요.", 409)
    return draft


def original_text(item):
    files = PromptFileService()
    text = files.read_text(item.content_path, getattr(item, "content_text", ""))
    if hashlib.sha256(text.encode()).hexdigest() != item.checksum:
        raise ApiError(
            "document_missing", "원문이 없거나 손상되었습니다. 저장을 중단했습니다.", 409
        )
    return text


def labels_of(item):
    return DocumentLabels.model_validate(item.document_meta or {})


def stamp(asset, labels, registered_at=None):
    now = utcnow().isoformat()
    asset.document_meta = {
        **labels.model_dump(),
        "registered_at": registered_at
        or (asset.document_meta or {}).get("registered_at")
        or (asset.created_at.isoformat() if asset.created_at else now),
        "modified_at": now,
    }


def record(
    session, version, asset, user, action, note="", *, reason="", parent_id=None, restored_from=None
):
    if action in {"mode", "promoted"}:
        stamp(asset, labels_of(asset))
    path = asset.content_path
    if not path:
        _, path, _ = PromptFileService().write_text(
            "prompt_assets", original_text(asset), asset.file_type
        )
    revision = DocumentRevision(
        agent_id=version.agent_id,
        version_number=version.version_number,
        file_name=asset.file_name,
        usage_mode=asset.usage_mode,
        action=action,
        actor=user.display_name,
        note=note,
        checksum=asset.checksum,
        content_path=path,
        document_meta={
            **(asset.document_meta or {}),
            "change": {
                "reason": reason.strip(),
                "parent_id": parent_id,
                "restored_from": restored_from,
            },
        },
    )
    session.add(revision)
    version.updated_at = utcnow()
    return revision


async def preserve(session, version, asset, user):
    original_text(asset)
    known = await session.scalar(
        select(DocumentRevision)
        .where(
            DocumentRevision.agent_id == version.agent_id,
            DocumentRevision.file_name == asset.file_name,
            DocumentRevision.checksum == asset.checksum,
            DocumentRevision.usage_mode == asset.usage_mode,
            DocumentRevision.action != "deleted",
        )
        .order_by(DocumentRevision.id.desc())
        .limit(1)
    )
    if known and snapshot_meta(known) == (asset.document_meta or {}):
        return known.id
    baseline = record(session, version, asset, user, "baseline")
    await session.flush()
    return baseline.id


def snapshot_meta(item):
    return {key: value for key, value in (item.document_meta or {}).items() if key != "change"}


async def revision_for(session, agent_id, revision_id):
    item = await session.get(DocumentRevision, revision_id)
    if not item or item.agent_id != agent_id:
        raise ApiError("not_found", "문서 이력을 찾을 수 없습니다.", 404)
    return item


async def revise(service, user, agent_id, payload, request_id):
    version = await draft_for_write(service, user, agent_id, payload.version_id)
    asset = next((a for a in version.prompt_assets if a.id == payload.asset_id), None)
    if payload.asset_id and (
        not asset or asset.checksum != payload.checksum or asset.usage_mode != payload.usage_mode
    ):
        raise ApiError(
            "document_changed", "문서가 변경되었습니다. 최신 초안을 확인한 후 다시 시도하세요.", 409
        )
    if (
        asset
        and payload.expected_revision is not None
        and payload.expected_revision != (asset.document_meta or {}).get("modified_at", "")
    ):
        raise ApiError(
            "document_changed", "문서 정보가 변경되었습니다. 최신 초안을 확인하세요.", 409
        )
    if not asset and not payload.revision_id:
        raise ApiError("not_found", "문서를 선택하세요.", 404)
    if asset and asset.usage_mode == "system_prompt":
        raise ApiError("prompt_in_use", "시스템 지시문은 설정 탭에서 수정하세요.", 409)

    session = service.session
    mode = asset.usage_mode if asset else None
    content = payload.content
    action = "edited"
    labels = payload.labels or (labels_of(asset) if asset else DocumentLabels())
    if payload.revision_id:
        old = await revision_for(session, agent_id, payload.revision_id)
        if asset and document_key(asset.file_name) != document_key(old.file_name):
            raise ApiError("wrong_document", "선택한 문서의 이력이 아닙니다.", 409)
        content = original_text(old)
        labels = labels_of(old)
        mode = old.usage_mode if old.usage_mode != "system_prompt" else "prompt_context"
        action = "restored"
        if not asset:
            return await service.upload_prompt_asset(
                user,
                agent_id,
                old.file_name,
                content,
                request_id,
                source_type="text",
                usage_mode=mode,
                restored_from=old.id,
                revision_note=payload.note.strip(),
                revision_reason=payload.reason,
            )
    settings = await SystemSettingsService(session).get_runtime_settings()
    service._validate_asset_extension(asset.file_name, settings.prompt_asset_allowed_extensions)
    if action == "edited":
        content = service._parse_prompt_asset_content(content, settings.prompt_asset_parse_mode)
    if not content.strip():
        raise ApiError("empty_document", "문서 내용을 입력하세요.")
    service._require_asset_within_policy(version, content, mode, settings, replacing=asset.id)
    guardrail = service.guardrails.validate_file(asset.file_name, content)
    if guardrail.is_blocking:
        raise ApiError(
            "guardrail_blocked",
            "문서 안전 검사를 통과하지 못했습니다.",
            details=guardrail.to_checks(),
        )
    checksum = hashlib.sha256(content.encode()).hexdigest()
    same_content = asset.checksum == checksum and asset.usage_mode == mode
    if same_content and labels == labels_of(asset):
        return asset

    parent_id = await preserve(session, version, asset, user)
    before = asset.checksum
    stamp(asset, labels)
    chunks = None
    if not same_content:
        asset.content_ref_id, asset.content_path, asset.content_text = (
            PromptFileService().write_text("prompt_assets", content, asset.file_type)
        )
        asset.checksum = checksum
        asset.file_size = len(content.encode())
        asset.usage_mode = mode
        await session.flush()
        chunks = await RagIndexService(session).index_asset(asset)
        if mode == "rag":
            await service._attach_rag_document_tools(user, version, request_id)
    record(
        session,
        version,
        asset,
        user,
        action,
        payload.note.strip(),
        reason=payload.reason,
        parent_id=parent_id,
        restored_from=payload.revision_id,
    )
    await write_audit(
        session,
        actor_user_id=user.id,
        action=f"prompt_asset.{action}",
        entity_type="prompt_asset",
        entity_id=asset.id,
        request_id=request_id,
        metadata={
            "agent_id": agent_id,
            "before": before,
            "after": checksum,
            "revision_id": payload.revision_id,
            "rag_chunk_count": chunks,
        },
    )
    await session.commit()
    return asset


def check_manifest(version, documents):
    if documents is not None:
        submitted = sorted((d.file_name, d.checksum, d.usage_mode) for d in documents)
        actual = sorted((a.file_name, a.checksum, a.usage_mode) for a in version.prompt_assets)
        stale = any(
            d.expected_revision is not None
            and not any(
                a.file_name == d.file_name
                and (a.document_meta or {}).get("modified_at", "") == d.expected_revision
                for a in version.prompt_assets
            )
            for d in documents
        )
        if submitted != actual or stale:
            raise ApiError(
                "documents_changed", "배포 대상 문서가 변경되었습니다. 새로고침 후 확인하세요.", 409
            )
    for asset in version.prompt_assets:
        original_text(asset)


async def upload(
    service,
    user,
    agent_id,
    file_name,
    content,
    request_id,
    source_type,
    usage_mode,
    restored_from,
    revision_note,
    labels,
    revision_reason,
):
    version = await draft_for_write(service, user, agent_id)
    settings = await SystemSettingsService(service.session).get_runtime_settings()
    file_name = file_name.strip()
    if not file_name or len(file_name) > 255:
        raise ApiError("invalid_name", "문서 이름을 확인하세요.")
    if any(document_key(a.file_name) == document_key(file_name) for a in version.prompt_assets):
        raise ApiError(
            "duplicate_document",
            "같은 이름의 문서가 있습니다. 문서의 수정 메뉴에서 교체하세요.",
            409,
        )
    usage_mode = service._validate_asset_usage_mode(usage_mode)
    if usage_mode == "system_prompt":
        raise ApiError("invalid_usage_mode", "등록한 문서에서 시스템 지시문 적용을 선택하세요.")
    source_type = source_type if source_type in {"file", "text"} else "file"
    file_type = service._validate_asset_extension(
        file_name, settings.prompt_asset_allowed_extensions
    )
    if not restored_from:
        content = service._parse_prompt_asset_content(content, settings.prompt_asset_parse_mode)
    if not content.strip():
        raise ApiError("empty_document", "문서 내용을 입력하세요.")
    service._require_asset_within_policy(version, content, usage_mode, settings)
    guardrail = service.guardrails.validate_file(file_name, content)
    if guardrail.is_blocking:
        raise ApiError(
            "guardrail_blocked",
            "Prompt asset failed guardrail checks",
            details=guardrail.to_checks(),
        )
    content_ref_id, content_path, content_preview = PromptFileService().write_text(
        "prompt_assets", content, file_type
    )
    asset = PromptAsset(
        agent_version_id=version.id,
        file_name=file_name,
        file_type=file_type,
        source_type=source_type,
        usage_mode=usage_mode,
        content_text=content_preview,
        content_ref_id=content_ref_id,
        content_path=content_path,
        checksum=hashlib.sha256(content.encode()).hexdigest(),
        file_size=len(content.encode()),
        sort_order=max((a.sort_order for a in version.prompt_assets), default=-1) + 1,
    )
    registered = None
    if restored_from:
        source = await revision_for(service.session, agent_id, restored_from)
        registered = source.document_meta.get("registered_at") or source.created_at.isoformat()
        labels = labels_of(source)
    stamp(asset, labels or DocumentLabels(), registered)
    service.session.add(asset)
    record(
        service.session,
        version,
        asset,
        user,
        "restored" if restored_from else "created",
        revision_note,
        reason=revision_reason,
        restored_from=restored_from,
    )
    await service.session.flush()
    chunk_count = await RagIndexService(service.session).index_asset(asset)
    if usage_mode == "rag":
        await service._attach_rag_document_tools(user, version, request_id)
    await write_audit(
        service.session,
        actor_user_id=user.id,
        action="prompt_asset.restored" if restored_from else "prompt_asset.created",
        entity_type="agent",
        entity_id=agent_id,
        request_id=request_id,
        metadata={
            "asset_id": asset.id,
            "revision_id": restored_from,
            "source_type": source_type,
            "usage_mode": usage_mode,
            "rag_chunk_count": chunk_count,
        },
    )
    await service.session.commit()
    return asset
