import json

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker
from test_markdown_context_search import create_agent_with_markdown_asset, make_users

from app.agent_runtime import agent_io, agent_loop
from app.agent_runtime.agent_loop import _agent_loop_available_tools
from app.api.routes.runs import build_runtime_payload
from app.models.run import AgentRun
from app.schemas.runtime import RuntimeRunRequest
from app.services.builtin_tools import MARKDOWN_GREP_TOOL_NAME
from app.services.system_settings_service import SystemSettingsService


@pytest.fixture
async def document_agent(session, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    user, _ = await make_users(session)
    agent, _ = await create_agent_with_markdown_asset(
        session,
        user,
        "# 담당자\n담당자 이름은 수영입니다.\n# 일정\n수영은 금요일까지 견적을 보냅니다.",
    )
    run = AgentRun(
        id="search", user_id=user.id, input_message="담당자와 기한", execution_mode="single_agent"
    )
    async with async_sessionmaker(session.bind, expire_on_commit=False)() as chat:
        payload = await build_runtime_payload(chat, run, [agent.versions[0].id])
    request = RuntimeRunRequest.model_validate_json(payload.model_dump_json())
    return request.selected_agent_versions[0].model_dump()


@pytest.mark.asyncio
async def test_search_only_document_can_be_followed_up_without_prompt_injection(
    session, document_agent, monkeypatch
):
    from langchain_core.messages import AIMessage, ToolMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    assert not document_agent["prompt_assets"]
    assert {t["tool_type"] for t in document_agent["tools"]} == {"rag", "grep"}
    assert {t["tool_type"] for t in _agent_loop_available_tools(document_agent)} == {"rag", "grep"}
    monkeypatch.setattr(
        agent_io, "AsyncSessionLocal", async_sessionmaker(session.bind, expire_on_commit=False)
    )

    def scripted_model(self, messages, **kwargs):
        responses = [m.content for m in messages if isinstance(m, ToolMessage)]
        if len(responses) < 2:
            grep = next(
                t
                for t in self.bound_tools
                if MARKDOWN_GREP_TOOL_NAME in agent_loop._bound_tool_description(t)
            )
            if responses:
                assert "수영" in responses[0]
            name = agent_loop._bound_tool_name(grep)
            args = {"keywords": ["수영" if responses else "담당자"]}
        else:
            assert "금요일" in responses[1]
            name, args = "WorkerAnswer", {"answer": "수영, 금요일"}
        call = {"id": f"call-{len(responses)}", "name": name, "args": args}
        return ChatResult(
            generations=[ChatGeneration(message=AIMessage(content="", tool_calls=[call]))]
        )

    model = agent_loop._runtime_fake_chat_model()
    monkeypatch.setattr(type(model), "_generate", scripted_model)
    monkeypatch.setattr(agent_loop, "_chat_model", lambda _: model)
    settings = await SystemSettingsService(session).get_runtime_settings()
    result = await agent_loop.WorkerAgentRunner().run(
        agent=document_agent,
        central_task={"question": "담당자와 기한"},
        state={"runtime_settings": settings.model_dump()},
        node="worker",
        prior_context="",
    )
    assert result.output == "수영, 금요일"
    assert [item["result"]["keywords"] for item in result.tool_results] == [["담당자"], ["수영"]]


@pytest.mark.asyncio
async def test_search_only_document_legacy_selection(document_agent, monkeypatch):
    ids = [tool["id"] for tool in document_agent["tools"]]

    async def select_both(*args, **kwargs):
        return json.dumps({"selected_tool_ids": ids})

    monkeypatch.setattr(agent_io, "_call_tool_selector", select_both)
    selected = await agent_io.select_agent_tools(document_agent, "담당자", state={}, node="worker")
    assert selected["selected_tool_ids"] == ids


def test_memory_alone_does_not_enable_search():
    agent = {
        "prompt_assets": ["메모리"],
        "has_rag_documents": False,
        "tools": [
            {"tool_type": "rag"},
            {"tool_type": "grep"},
            {"tool_type": "python"},
        ],
    }
    assert _agent_loop_available_tools(agent) == [{"tool_type": "python"}]


@pytest.mark.asyncio
async def test_five_sequential_operations_and_verified_answer(session, document_agent, monkeypatch):
    from langchain_core.messages import AIMessage, ToolMessage
    from langchain_core.outputs import ChatGeneration, ChatResult

    document_agent["search_mode"] = "deep"
    monkeypatch.setattr(
        agent_io, "AsyncSessionLocal", async_sessionmaker(session.bind, expire_on_commit=False)
    )

    def scripted(self, messages, **kwargs):
        replies = [json.loads(m.content)["result"] for m in messages if isinstance(m, ToolMessage)]
        step = len(replies)
        grep = next(
            t
            for t in self.bound_tools
            if MARKDOWN_GREP_TOOL_NAME in agent_loop._bound_tool_description(t)
        )
        name = agent_loop._bound_tool_name(grep)
        if step == 0:
            args = {"operation": "list_documents"}
        else:
            asset = replies[0]["documents"][0]["prompt_asset_id"]
            args = {"prompt_asset_id": asset}
            if step == 1:
                args.update(operation="list_headings")
            elif step == 2:
                args = {"keywords": ["수영"], "prompt_asset_ids": [asset]}
            elif step == 3:
                args.update(operation="read_lines", start_line=4, end_line=4)
            elif step == 4:
                args.update(operation="verify_evidence", quote=replies[3]["matches"][0]["excerpt"])
            else:
                assert replies[4]["verified"]
                name, args = "WorkerAnswer", {"answer": "수영, 금요일"}
        call = {"id": str(step), "name": name, "args": args}
        return ChatResult(
            generations=[ChatGeneration(message=AIMessage(content="", tool_calls=[call]))]
        )

    model = agent_loop._runtime_fake_chat_model()
    monkeypatch.setattr(type(model), "_generate", scripted)
    monkeypatch.setattr(agent_loop, "_chat_model", lambda _: model)
    result = await agent_loop.WorkerAgentRunner().run(
        agent=document_agent,
        central_task={"question": "담당자와 기한"},
        state={},
        node="worker",
        prior_context="",
    )
    assert result.output == "수영, 금요일"
    assert len(result.tool_results) == 5


@pytest.mark.asyncio
async def test_duplicate_search_does_not_consume_remaining_calls(
    document_agent, session, monkeypatch
):
    monkeypatch.setattr(
        agent_io, "AsyncSessionLocal", async_sessionmaker(session.bind, expire_on_commit=False)
    )
    context = agent_loop.AgentLoopToolContext(document_agent, "담당자", {}, "worker", 2)
    grep = next(t for t in document_agent["tools"] if t["tool_type"] == "grep")
    await agent_loop._run_platform_tool(context, grep, {"keywords": ["담당자"]})
    repeat = await agent_loop._run_platform_tool(
        context, grep, {"keywords": ["담당자"], "offset": 0}
    )
    assert "duplicate_search" in repeat
    changed = await agent_loop._run_platform_tool(context, grep, {"keywords": ["수영"]})
    assert "금요일" in changed
    assert len(context.tool_results) == 2

@pytest.mark.asyncio
async def test_nested_document_events_reach_chat(session, document_agent, monkeypatch):
    from test_runtime_events import create_run, parse_sse

    from app.agent_runtime.events import stream_runtime_events

    user = await create_run(session, "nested-document-events")
    document_agent["search_mode"] = "deep"
    monkeypatch.setattr(agent_io, "AsyncSessionLocal", async_sessionmaker(session.bind, expire_on_commit=False))
    payload = RuntimeRunRequest(
        run_id="nested-document-events",
        user_id=user.id,
        input_message="문서에서 담당자 찾아줘",
        execution_mode="single_agent",
        selected_agent_versions=[document_agent],
        runtime_settings={"agent_loop_mode": "all"},
    )
    events = [parse_sse(chunk) async for chunk in stream_runtime_events(session, payload)]
    assert events[-1][0] == "run.completed"
    assert events[-1][1]["rag_references"]
    finished = [d for e, d in events if e == "tool.completed"]
    assert len(finished) == 4
    assert finished[-1]["operation"] == "verify_evidence"
    assert finished[-1]["verified"] is True
