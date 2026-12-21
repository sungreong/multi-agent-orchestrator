import pytest
from starlette.requests import Request
from test_markdown_context_search import create_agent_with_markdown_asset, make_users

from app.api.routes.prompt_assets import delete_prompt_asset
from app.core.errors import ApiError
from app.services.agent_service import AgentService
from app.services.prompt_file_service import PromptFileService
from app.services.publish_service import PublishService


@pytest.fixture
async def docs(session, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    user, admin = await make_users(session)
    agent, asset = await create_agent_with_markdown_asset(session, user, "환불 기간 7일")
    return user, admin, agent, asset


def request():
    return Request({"type": "http", "headers": []})


@pytest.mark.asyncio
async def test_review_and_published_documents_cannot_be_deleted(session, docs):
    user, admin, agent, _ = docs
    service = AgentService(session)
    review = await service.create_publish_request(user, agent.id, "review")
    version = await service.repo.get_version(review.agent_version_id)
    asset = version.prompt_assets[0]
    for actor in (user, admin):
        with pytest.raises(ApiError) as caught:
            await delete_prompt_asset(asset.id, request(), session, actor)
        assert caught.value.status_code == 409
        if actor == user:
            await PublishService(session).approve(admin, review.id, "ok", "approve")
    assert PromptFileService().read_prompt_asset(asset) == "환불 기간 7일"


@pytest.mark.asyncio
async def test_duplicate_document_needs_explicit_edit(session, docs):
    user, _, agent, _ = docs
    with pytest.raises(ApiError) as caught:
        await AgentService(session).upload_prompt_asset(
            user, agent.id, "REFUND.md", "바뀐 정책", "duplicate"
        )
    assert caught.value.status_code == 409


@pytest.mark.asyncio
async def test_edit_reindex_conflict_restore_and_publish(session, docs):
    from sqlalchemy import select

    from app.api.routes.prompt_assets import content, history, save_revision
    from app.models.knowledge import AgentKnowledgeChunk
    from app.schemas.agent import DocumentEdit, DocumentManifestItem
    from app.services.markdown_context_search_service import MarkdownContextSearchService

    user, _, agent, asset = docs
    service = AgentService(session)
    review = await service.create_publish_request(user, agent.id, "freeze")
    draft = asset.agent_version_id
    frozen = await service.repo.get_version(review.agent_version_id)
    original = DocumentManifestItem.model_validate(asset, from_attributes=True)
    edit = DocumentEdit(
        version_id=draft,
        asset_id=asset.id,
        checksum=asset.checksum,
        usage_mode="rag",
        content="환불 기간 30일",
        note="새 약관",
        reason="  고객 요청  ",
    )
    updated = await save_revision(agent.id, edit, request(), session, user)
    assert original.checksum != updated.checksum
    tested = await service.run_agent_test(user, agent.id, "환불 규정 찾아줘")
    assert tested["tested_documents"] == [
        {
            "file_name": updated.file_name,
            "checksum": updated.checksum,
            "usage_mode": "rag",
            "document_meta": updated.document_meta,
        }
    ]
    assert PromptFileService().read_prompt_asset(frozen.prompt_assets[0]) == "환불 기간 7일"
    assert await MarkdownContextSearchService(session).search(draft, ["30일"])
    chunks = (
        await session.scalars(
            select(AgentKnowledgeChunk).where(AgentKnowledgeChunk.prompt_asset_id == asset.id)
        )
    ).all()
    assert chunks and all("7일" not in chunk.content_text for chunk in chunks)
    with pytest.raises(ApiError, match="변경"):
        await save_revision(agent.id, edit, request(), session, user)
    rows = await history(agent.id, session, user)
    assert [r["action"] for r in rows] == ["edited", "created"]
    assert rows[0]["note"] == "새 약관"
    assert rows[0]["reason"] == "고객 요청"
    assert rows[0]["parent_id"] == rows[1]["id"]
    assert rows[1]["parent_id"] is None
    assert "change" not in updated.document_meta
    assert [r["revision_number"] for r in rows] == [2, 1]
    assert (await content(agent.id, session, user, revision_id=rows[1]["id"]))[
        "content"
    ] == "환불 기간 7일"
    await delete_prompt_asset(updated.id, request(), session, user)
    restore = DocumentEdit(version_id=draft, revision_id=rows[1]["id"], reason="원복")
    restored = await save_revision(agent.id, restore, request(), session, user)
    assert restored.checksum == original.checksum
    recovery = (await history(agent.id, session, user))[0]
    assert recovery["reason"] == "원복"
    assert recovery["restored_from"] == rows[1]["id"]
    assert recovery["parent_id"] is None
    assert await MarkdownContextSearchService(session).search(draft, ["7일"])
    await service.cancel_pending_publish_request(user, agent.id, "cancel")
    with pytest.raises(ApiError) as caught:
        await service.create_publish_request(user, agent.id, "conflict", documents=[])
    assert caught.value.code == "documents_changed"
    await service.create_publish_request(user, agent.id, "ok", documents=[original])


@pytest.mark.asyncio
async def test_history_access_mode_and_cross_agent_restore(session, docs):
    from app.api.routes.prompt_assets import content, history, save_revision
    from app.models.user import User
    from app.schemas.agent import DocumentEdit

    user, _, agent, asset = docs
    service = AgentService(session)
    stranger = User(email="outsider@sample.test", display_name="Other", role="user")
    session.add(stranger)
    await session.commit()
    with pytest.raises(ApiError) as denied:
        await history(agent.id, session, stranger)
    assert denied.value.status_code == 403
    await service.update_prompt_asset_mode(user, agent.id, asset.id, "prompt_context", "change")
    rows = await history(agent.id, session, user)
    assert rows[0]["action"] == "mode"
    second, another = await create_agent_with_markdown_asset(session, user, "다른 버전")
    with pytest.raises(ApiError) as mismatch:
        await content(second.id, session, user, revision_id=rows[0]["id"])
    assert mismatch.value.status_code == 404
    with pytest.raises(ApiError):
        await save_revision(
            second.id,
            DocumentEdit(
                version_id=another.agent_version_id,
                asset_id=another.id,
                checksum=another.checksum,
                usage_mode="rag",
                revision_id=rows[0]["id"],
            ),
            request(),
            session,
            user,
        )
    restored = await save_revision(
        agent.id,
        DocumentEdit(
            version_id=asset.agent_version_id,
            asset_id=asset.id,
            checksum=asset.checksum,
            usage_mode="prompt_context",
            revision_id=rows[1]["id"],
        ),
        request(),
        session,
        user,
    )
    assert restored.usage_mode == "rag"


@pytest.mark.asyncio
async def test_full_source_and_missing_file_block_publish(session, docs):
    from app.api.routes.prompt_assets import content, history, save_revision
    from app.schemas.agent import DocumentEdit

    user, _, agent, asset = docs
    text = "설명" * 900 + "마지막 조항"
    payload = DocumentEdit(
        version_id=asset.agent_version_id,
        asset_id=asset.id,
        checksum=asset.checksum,
        usage_mode="rag",
        content=text,
    )
    updated = await save_revision(agent.id, payload, request(), session, user)
    assert len(updated.content_text) < len(text)
    assert (await content(agent.id, session, user, asset_id=asset.id))["content"] == text
    payload.checksum = updated.checksum
    await save_revision(agent.id, payload, request(), session, user)
    assert len(await history(agent.id, session, user)) == 2
    updated.content_path = "prompt_assets/missing.txt"
    await session.commit()
    with pytest.raises(ApiError) as missing:
        await AgentService(session).create_publish_request(user, agent.id, "missing")
    assert missing.value.code == "document_missing"


@pytest.mark.asyncio
async def test_version_labels_survive_release_conflict_and_restore(session, docs):
    from app.api.routes.prompt_assets import history, save_revision
    from app.schemas.agent import DocumentEdit

    user, _, agent, asset = docs

    def edit(**kw):
        return DocumentEdit(
            version_id=asset.agent_version_id,
            asset_id=asset.id,
            checksum=asset.checksum,
            usage_mode="rag",
            content="환불 기간 7일",
            **kw,
        )

    original_id = asset.content_ref_id
    updated = await save_revision(
        agent.id,
        edit(labels={"version_tag": "  2026.12 ", "keywords": [" 환불 ", "환불", "FAQ", "faq"]}),
        request(),
        session,
        user,
    )
    meta = updated.document_meta
    assert updated.content_ref_id == original_id
    assert meta["version_tag"] == "2026.12" and meta["keywords"] == ["환불", "FAQ"]
    assert meta["registered_at"] <= meta["modified_at"]
    rows = await history(agent.id, session, user)
    assert rows[0]["document_meta"] == meta
    with pytest.raises(ApiError) as caught:
        await save_revision(agent.id, edit(expected_revision="old"), request(), session, user)
    assert caught.value.status_code == 409
    service = AgentService(session)
    review = await service.create_publish_request(user, agent.id, "review")
    frozen = (await service.repo.get_version(review.agent_version_id)).prompt_assets[0]
    assert frozen.document_meta == meta
    restored = await save_revision(
        agent.id, edit(revision_id=rows[-1]["id"]), request(), session, user
    )
    chain = await history(agent.id, session, user)
    assert chain[0]["parent_id"] == rows[0]["id"]
    assert chain[0]["restored_from"] == rows[-1]["id"]
    assert restored.document_meta["version_tag"] == ""
    assert restored.document_meta["registered_at"] == meta["registered_at"]
    assert frozen.document_meta == meta
