from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker
from test_document_revisions import request
from test_markdown_context_search import create_agent_with_markdown_asset, make_users

from app.agent_runtime.agent_io import _execute_tool_with_cache
from app.agent_runtime.rag_references import collect_rag_references
from app.api.routes.prompt_assets import save_revision
from app.models.audit import AuditLog
from app.models.user import User
from app.schemas.agent import DocumentEdit
from app.services.agent_service import AgentService
from app.services.builtin_tools import run_contextual_tool
from app.services.observability_service import ObservabilityService
from app.services.publish_service import PublishService


@pytest.mark.asyncio
async def test_chat_document_history_scopes_and_compare(session, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    owner, admin = await make_users(session)
    agent, asset = await create_agent_with_markdown_asset(session, owner, "환불 기간 7일")
    reader = User(email="reader@example.test", display_name="Reader", role="user")
    session.add(reader)
    await session.commit()
    service = AgentService(session)

    async def call(actor, item, op, **kw):
        return await run_contextual_tool(
            session,
            agent_version_id=item.agent_version_id,
            user_id=actor.id,
            tool={"tool_type": "grep"},
            input_message="버전 비교",
            payload={"operation": op, "prompt_asset_id": item.id, **kw},
        )

    async def edit(text):
        await save_revision(
            agent.id,
            DocumentEdit(
                version_id=asset.agent_version_id,
                asset_id=asset.id,
                checksum=asset.checksum,
                usage_mode="rag",
                content=text,
                reason="내부 계약 조건",
                note="기한 변경",
            ),
            request(),
            session,
            owner,
        )

    async def release():
        review = await service.create_publish_request(owner, agent.id, "release")
        await PublishService(session).approve(admin, review.id, "ok", "approve")
        if asset.content_text == "환불 기간 7일":
            review.reviewed_at = datetime.now(UTC) - timedelta(days=3)
            await session.commit()
        return (await service.repo.get_version(review.agent_version_id)).prompt_assets[0]

    first = await release()
    await edit("미공개 10일")
    await edit("환불 기간 30일")
    published = await release()
    await edit("다음 초안 45일")
    public = await call(reader, published, "list_document_versions")
    assert [i["version"] for i in public["result"]["versions"]] == [3, 1]
    assert "내부" not in str(public)
    prior = public["result"]["versions"][-1]["published_at"][:10]
    old = await call(reader, published, "get_document_at_date", as_of=prior)
    assert "7일" in old["result"]["matches"][0]["excerpt"]
    diff = await call(reader, published, "compare_document_versions")
    assert "7일" in diff["result"]["diff"] and "30일" in diff["result"]["diff"]
    assert "미공개" not in str(diff) and "내부" not in str(diff)
    for n in [2, 4]:
        assert not (await call(reader, published, "read_document_version", version=n))["ok"]
    assert not (await call(reader, first, "read_document_version", version=3))["ok"]
    assert not (await call(reader, asset, "list_document_versions"))["ok"]
    assert not (await call(reader, published, "get_document_at_date", as_of="1999-01-01"))["ok"]
    day = public["result"]["versions"][0]["published_at"][:10]
    assert not (await call(reader, first, "get_document_at_date", as_of=day))["ok"]
    dated = await call(reader, published, "get_document_at_date", as_of=day)
    assert "30일" in dated["result"]["matches"][0]["excerpt"]
    found = await call(admin, asset, "search_document_history", history_query="계약")
    assert len(found["result"]["versions"]) == 3
    assert "내부 계약 조건" in str(found)
    assert "45일" in str(await call(owner, asset, "read_document_version", version=4))
    answer = await service.run_agent_test(owner, agent.id, "환불 문서 v1과 v3 차이 알려줘")
    assert "7일" in answer["output"] and "30일" in answer["output"]
    assert "내부 계약 조건" in answer["output"]
    references = collect_rag_references([answer])
    assert references[0]["heading_path"] == ["초안 이력", "v1 → v3"]

    async def cached(actor, item):
        return await _execute_tool_with_cache(
            {"version_id": item.agent_version_id},
            {"tool_type": "grep", "id": "history"},
            input_message="문서 버전 목록",
            payload={"operation": "list_document_versions", "prompt_asset_id": item.id},
            state={
                "user_id": actor.id,
                "document_session_factory": async_sessionmaker(session.bind),
            },
        )

    assert (await cached(owner, asset))["ok"]
    assert not (await cached(reader, asset))["ok"]
    assert (await cached(reader, published))["ok"]
    assert "v1" in answer["output"] and "v3" in answer["output"]
    await service.create_text_prompt_asset(
        owner, agent.id, "extra", "md", "다른 파일", "rag", "new"
    )
    answer = await service.run_agent_test(owner, agent.id, "refund.md 문서 v1과 v3 비교해줘")
    assert "7일" in answer["output"] and "30일" in answer["output"]
    await PublishService(session).disable_agent(admin, agent.id, "disable")
    assert not (await cached(reader, published))["ok"]


@pytest.mark.asyncio
async def test_admin_tool_history_filters_by_entity(session):
    for tool_id in ("first", "second"):
        session.add(
            AuditLog(
                action="tool.updated", entity_type="tool", entity_id=tool_id, request_id="edit"
            )
        )
    await session.commit()
    rows = await ObservabilityService(session).list_audit_logs(
        since_days=90, entity_type="tool", entity_id="first"
    )
    assert [row.entity_id for row in rows] == ["first"]
