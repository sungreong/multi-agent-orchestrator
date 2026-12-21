import pytest
from test_markdown_context_search import create_agent_with_markdown_asset, make_users

from app.schemas.agent import AgentDraftUpdate, DocumentLabels
from app.services.agent_service import AgentService
from app.services.builtin_tools import run_contextual_tool


@pytest.fixture
async def library(session, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    user, _ = await make_users(session)
    agent, first = await create_agent_with_markdown_asset(
        session, user, "# 정책\n환불 7일\n## 예외\n환불 30일\n" + "가" * 6500
    )
    second = await AgentService(session).create_text_prompt_asset(
        user, agent.id, "other", "md", "# 기준\n환불 14일", "rag", "other",
        labels=DocumentLabels(version_tag="v2", keywords=["반품"])
    )

    async def call(**kwargs):
        return await run_contextual_tool(
            session,
            agent_version_id=agent.versions[0].id,
            tool={"tool_type": "grep"},
            input_message="환불",
            payload=kwargs,
        )

    return call, first, second, agent, user


@pytest.mark.asyncio
async def test_fair_search_and_cursor(library):
    call, first, second, *_ = library
    page = (await call(keywords=["환불"], max_results=2))["result"]
    assert {m["prompt_asset_id"] for m in page["matches"]} == {first.id, second.id}
    tail = (await call(keywords=["환불"], offset=page["next_offset"]))["result"]
    assert len(tail["matches"]) == 1
    assert tail["next_offset"] is None


@pytest.mark.asyncio
async def test_read_verify_and_isolate(library):
    call, first, second, *_ = library
    assert len((await call(operation="list_documents"))["result"]["documents"]) == 2
    args = {"prompt_asset_id": first.id}
    headings = (await call(operation="list_headings", **args))["result"]["headings"]
    assert headings[1]["line"] == 3
    page = (await call(operation="read_document", **args))["result"]
    tail = (await call(operation="read_document", offset=page["next_offset"], **args))["result"]
    assert (page["matches"][0]["excerpt"] + tail["matches"][0]["excerpt"]).endswith("가" * 6500)
    scope = dict(args, start_line=2, end_line=2)
    assert (await call(operation="read_lines", **scope))["result"]["matches"][0][
        "excerpt"
    ] == "환불 7일"
    for quote, expected in [("환불 7일", True), ("환불 30일", False)]:
        assert (await call(operation="verify_evidence", quote=quote, **scope))["result"][
            "verified"
        ] is expected
    assert not (await call(operation="read_document", prompt_asset_id="../secret"))["ok"]
    assert not (await call(operation="read_lines", start_line=4, end_line=1, **args))["ok"]
    compared = await call(operation="compare_documents", **args, other_asset_id=second.id)
    assert "환불 14일" in compared["result"]["diff"]


@pytest.mark.asyncio
async def test_quick_studio_uses_saved_mode(session, library):
    _, _, _, agent, user = library
    service = AgentService(session)
    await service.update_draft(user, agent.id, AgentDraftUpdate(search_mode="quick"), "mode")
    result = await service.run_agent_test(user, agent.id, "환불 규정 찾아줘")
    assert [item["tool_type"] for item in result["tool_results"]] == ["rag"]


@pytest.mark.asyncio
@pytest.mark.parametrize("mode, last", [("exact", "read_lines"), ("deep", "verify_evidence")])
async def test_studio_follows_source(session, library, mode, last):
    _, _, _, agent, user = library
    service = AgentService(session)
    await service.update_draft(user, agent.id, AgentDraftUpdate(search_mode=mode), "mode")
    result = await service.run_agent_test(user, agent.id, "환불 규정 찾아줘")
    final = result["tool_results"][-1]["result"]
    assert final["search_type"] == last
    assert "환불" in result["output"]
    if mode == "deep":
        assert final["verified"]


@pytest.mark.asyncio
async def test_related_and_wrong_version(session, library):
    call, first, second, _, user = library
    _, other = await create_agent_with_markdown_asset(session, user, "환불 secret")
    related = await call(operation="find_related", prompt_asset_id=first.id, keywords=["환불"])
    assert [d["prompt_asset_id"] for d in related["result"]["documents"]] == [second.id]
    tagged = await call(operation="find_related", prompt_asset_id=first.id, keywords=["반품"])
    assert tagged["result"]["documents"][0]["matched_keywords"] == ["반품"]
    listing = (await call(operation="list_documents"))["result"]["documents"]
    assert next(d for d in listing if d["prompt_asset_id"] == second.id)["version_tag"] == "v2"
    assert not (await call(operation="read_document", prompt_asset_id=other.id))["ok"]


@pytest.mark.asyncio
async def test_studio_pages_keep_filters(session, library):
    _, first, _, agent, user = library
    service = AgentService(session)
    params = {"prompt_asset_ids": [first.id], "max_results": 1}
    _, hits, _, cursor = await service.search_markdown_grep(user, agent.id, "환불", **params)
    assert cursor == 1
    _, tail, _, end = await service.search_markdown_grep(
        user, agent.id, "환불", offset=cursor, **params
    )
    assert end is None
    assert hits[0].start_line != tail[0].start_line
    assert tail[0].prompt_asset_id == first.id
