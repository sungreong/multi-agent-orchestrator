from __future__ import annotations

import json

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.agent_runtime.events import stream_runtime_events
from app.core.database import Base
from app.models.chat import ChatMessage, ChatSession
from app.models.run import AgentRun, AgentRunStep
from app.models.user import User
from app.schemas.runtime import RuntimeAgentVersion, RuntimeRunRequest, RuntimeTool


@pytest.fixture()
async def session():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as db:
        yield db
    await engine.dispose()


def parse_sse(chunk: bytes) -> tuple[str, dict]:
    event = "message"
    data = "{}"
    for line in chunk.decode("utf-8").splitlines():
        if line.startswith("event: "):
            event = line.removeprefix("event: ")
        if line.startswith("data: "):
            data = line.removeprefix("data: ")
    return event, json.loads(data)


def runtime_agent(agent_id: str, version_id: str, name: str) -> RuntimeAgentVersion:
    return RuntimeAgentVersion(
        agent_id=agent_id,
        version_id=version_id,
        name=name,
        system_prompt=f"{name} prompt.",
        model_provider="fake",
        model_name="fake",
        temperature=0.2,
        max_output_tokens=800,
    )


async def create_run(session, run_id: str) -> User:
    user = User(email=f"{run_id}@example.com", display_name="SSE User", role="user")
    session.add(user)
    await session.flush()
    session.add(
        AgentRun(
            id=run_id,
            user_id=user.id,
            input_message="출시 리스크를 검토해줘",
            execution_mode="all_selected_multi_agent",
        )
    )
    await session.commit()
    return user


async def create_session_run(session, run_id: str) -> tuple[User, ChatSession]:
    user = User(email=f"{run_id}@example.com", display_name="SSE User", role="user")
    session.add(user)
    await session.flush()
    chat_session = ChatSession(owner_user_id=user.id, title="RAG chat")
    session.add(chat_session)
    await session.flush()
    session.add(
        AgentRun(
            id=run_id,
            session_id=chat_session.id,
            user_id=user.id,
            input_message="환불 정책 알려줘",
            execution_mode="single_agent",
        )
    )
    await session.commit()
    return user, chat_session


@pytest.mark.asyncio
async def test_runtime_sse_uses_langgraph_writer_for_single_agent(session) -> None:
    user = await create_run(session, "run-single-sse")
    payload = RuntimeRunRequest(
        run_id="run-single-sse",
        user_id=user.id,
        input_message="바로 답해줘",
        execution_mode="all_selected_multi_agent",
        selected_agent_versions=[runtime_agent("agent-1", "version-1", "단일 에이전트")],
    )

    events = [parse_sse(chunk) async for chunk in stream_runtime_events(session, payload)]
    event_names = [event for event, _data in events]
    seqs = [data["seq"] for _event, data in events]

    assert seqs == sorted(seqs)
    assert "run.started" in event_names
    assert "step.started" in event_names
    assert "llm.started" in event_names
    assert "llm.completed" in event_names
    assert "token.delta" in event_names
    assert "run.completed" in event_names
    assert all(data.get("step") not in {"planner", "router"} for _event, data in events)
    llm_start = next(data for event, data in events if event == "llm.started")
    assert llm_start["model_provider"] == "fake"
    assert llm_start["model_name"] == "fake"
    assert event_names.index("token.delta") < event_names.index("run.completed")

    run = await session.get(AgentRun, "run-single-sse")
    assert run.status == "completed"
    assert run.final_answer
    llm_step = await session.scalar(select(AgentRunStep).where(AgentRunStep.step_type == "llm_call"))
    assert llm_step.metadata_json["model_provider"] == "fake"
    assert llm_step.metadata_json["max_output_tokens"] == 800


@pytest.mark.asyncio
async def test_runtime_sse_streams_tool_input_and_output(session) -> None:
    user = await create_run(session, "run-tool-sse")
    agent = runtime_agent("agent-1", "version-1", "툴 에이전트")
    agent.tools = [
        RuntimeTool(
            id="tool-1",
            name="length_tool",
            description="Counts input length.",
            script_code=(
                "def run(payload):\n"
                "    text = payload.get('input', '')\n"
                "    return {'text': text, 'length': len(text)}"
            ),
            timeout_seconds=3,
        )
    ]
    payload = RuntimeRunRequest(
        run_id="run-tool-sse",
        user_id=user.id,
        input_message="바로 답해줘 길이를 확인해줘",
        runtime_settings={"agent_loop_mode": "legacy"},
        execution_mode="all_selected_multi_agent",
        selected_agent_versions=[agent],
    )

    events = [parse_sse(chunk) async for chunk in stream_runtime_events(session, payload)]
    tool_started = next(data for event, data in events if event == "tool.started")
    tool_completed = next(data for event, data in events if event == "tool.completed")

    assert tool_started["input"] == {"input": "바로 답해줘 길이를 확인해줘"}
    assert tool_completed["ok"] is True
    assert tool_completed["output"] == {"text": "바로 답해줘 길이를 확인해줘", "length": 15}
    assert "\"length\": 15" in tool_completed["output_preview"]
    assert tool_completed["output_truncated"] is False


@pytest.mark.asyncio
async def test_runtime_sse_streams_multi_agent_central_flow(session) -> None:
    user = await create_run(session, "run-multi-sse")
    payload = RuntimeRunRequest(
        run_id="run-multi-sse",
        user_id=user.id,
        input_message="출시 리스크를 관점별로 검토해줘",
        execution_mode="all_selected_multi_agent",
        selected_agent_versions=[
            runtime_agent("agent-product", "version-product", "제품 에이전트"),
            runtime_agent("agent-risk", "version-risk", "리스크 에이전트"),
        ],
    )

    events = [parse_sse(chunk) async for chunk in stream_runtime_events(session, payload)]
    event_names = [event for event, _data in events]
    planner_tasks = [data for event, data in events if event == "planner.task.created"]

    assert len(planner_tasks) == 2
    assert "agent_contracts.compiled" in event_names
    assert "task.created" in event_names
    assert "task.started" in event_names
    assert "task.completed" in event_names
    assert "synthesis.verification.completed" in event_names
    assert "harness.decision.recorded" in event_names
    assert "agent.token.delta" in event_names
    assert "token.delta" in event_names
    assert "run.completed" in event_names
    assert any(data.get("step") == "synthesizer" for event, data in events if event == "step.completed")

    steps = list((await session.scalars(select(AgentRunStep))).all())
    step_types = {step.step_type for step in steps}
    assert {
        "central_planner",
        "router",
        "harness_decision",
        "task_lifecycle",
        "synthesis_verification",
        "llm_call",
        "worker",
        "synthesizer",
    }.issubset(step_types)
    harness_steps = [step for step in steps if step.step_type == "harness_decision"]
    assert any(step.metadata_json["stage"] == "planner" for step in harness_steps)
    assert any(step.metadata_json["stage"] == "router" for step in harness_steps)


@pytest.mark.asyncio
async def test_runtime_persists_rag_references_on_completed_chat_message(session, monkeypatch) -> None:
    user, chat_session = await create_session_run(session, "run-rag-sse")
    agent = runtime_agent("agent-1", "version-1", "문서 에이전트")
    rag_tool_result = {
        "tool_id": "tool-rag",
        "tool_name": "에이전트 문서 검색(RAG)",
        "tool_type": "rag",
        "input": {"query": "환불 정책 알려줘"},
        "agent_id": "agent-1",
        "agent_version_id": "version-1",
        "agent_name": "문서 에이전트",
        "ok": True,
        "result": {
            "matches": [
                {
                    "prompt_asset_id": "asset-1",
                    "file_name": "refund-policy.md",
                    "chunk_index": 0,
                    "score": 0.91,
                    "content": "환불 정책은 결제 후 7일 이내에만 가능합니다.",
                }
            ]
        },
        "error": "",
        "elapsed_ms": 12,
    }
    grep_tool_result = {
        "tool_id": "tool-grep",
        "tool_name": "에이전트 문서 키워드 검색(Grep)",
        "tool_type": "grep",
        "input": {"keywords": ["환불"]},
        "agent_id": "agent-1",
        "agent_version_id": "version-1",
        "agent_name": "문서 에이전트",
        "ok": True,
        "result": {
            "search_type": "keyword_grep",
            "matches": [
                {
                    "prompt_asset_id": "asset-1",
                    "file_name": "refund-policy.md",
                    "file_path": "prompt_assets/refund-policy.md",
                    "start_line": 3,
                    "end_line": 5,
                    "heading_path": ["환불 정책"],
                    "matched_keywords": ["환불"],
                    "matched_lines": [{"line": 4, "text": "환불 정책은 결제 후 7일 이내입니다."}],
                    "excerpt": "## 환불 정책\n환불 정책은 결제 후 7일 이내입니다....[truncated]",
                }
            ],
        },
        "error": "",
        "elapsed_ms": 8,
    }

    async def fake_iter_graph_stream(_state):
        yield (
            "updates",
            {
                "single_worker": {
                    "worker_results": [
                        {
                            "agent_version_id": "version-1",
                            "agent_name": "문서 에이전트",
                            "central_task": "환불 정책 알려줘",
                            "output": "환불은 결제 후 7일 이내에 가능합니다.",
                            "tool_results": [rag_tool_result, grep_tool_result],
                            "model_config": {"model_provider": "fake", "model_name": "fake"},
                        }
                    ],
                    "final_answer": "환불은 결제 후 7일 이내에 가능합니다.",
                }
            },
        )

    monkeypatch.setattr("app.agent_runtime.events.iter_graph_stream", fake_iter_graph_stream)
    payload = RuntimeRunRequest(
        run_id="run-rag-sse",
        user_id=user.id,
        input_message="환불 정책 알려줘",
        execution_mode="single_agent",
        selected_agent_versions=[agent],
    )

    events = [parse_sse(chunk) async for chunk in stream_runtime_events(session, payload)]
    completed = next(data for event, data in events if event == "run.completed")
    assistant_message = await session.scalar(
        select(ChatMessage).where(
            ChatMessage.session_id == chat_session.id,
            ChatMessage.role == "assistant",
        )
    )

    assert completed["rag_references"][0]["file_name"] == "refund-policy.md"
    assert completed["rag_references"][0]["content"].startswith("환불 정책")
    assert completed["rag_references"][1]["reference_type"] == "grep"
    assert completed["rag_references"][1]["start_line"] == 3
    assert completed["rag_references"][1]["matched_keywords"] == ["환불"]
    assert completed["rag_references"][1]["content_truncated"] is True
    assert assistant_message is not None
    assert assistant_message.metadata_json["rag_references"][0]["chunk_index"] == 0
    assert assistant_message.metadata_json["rag_references"][1]["tool_type"] == "grep"
