import pytest
from test_execution_modes import Script, _state, _tool, _use

from app.agent_runtime import agent_io
from app.agent_runtime.cache import clear_runtime_exact_cache
from app.agent_runtime.graph import build_runtime_graph
from app.schemas.chat import RunOptions


@pytest.fixture(autouse=True)
def _clean():
    clear_runtime_exact_cache()
    yield
    clear_runtime_exact_cache()


@pytest.mark.parametrize(("mode", "parents"), [
    ("research_write", ["", "", "", "ABC"]),
    ("draft_review", ["", "A", "A", "A"]),
    ("review_write", ["", "A", "A", "ABC"]),
    ("review_write", ["", "A"]),
])
@pytest.mark.asyncio
async def test_template_edges(monkeypatch, mode, parents):
    script = _use(monkeypatch, Script())
    keys = "abcd"[:len(parents)]
    state = _state(mode, keys=keys)
    result = await build_runtime_graph().ainvoke(state)
    assert not script.of("planner") and not script.of("synthesizer")
    assert len(script.of("worker")) == len(keys)
    for call in script.of("worker"):
        expected = parents[keys.index(call["agent"][-1].lower())]
        for key in keys.upper():
            assert (f"에이전트 {key} 독립 답변" in call["prompt"]) == (key in expected)
    assert result["execution_strategy"] == "staged"
    assert ("에이전트 A 독립 답변" in result["final_answer"]) == (mode == "draft_review")


@pytest.mark.parametrize(("question", "mode"), [
    ("각자 조사해서 안내문으로 정리해 줘", "research_write"),
    ("초안을 각각 검토해 줘", "draft_review"),
    ("초안 검토하고 수정해줘", "review_write"),
    ("초안 검토만 하고 수정은 하지 마", "draft_review"),
    ("별도 검토 없이 초안을 다듬어 줘", "research_write"),
])
@pytest.mark.asyncio
async def test_auto_graph_keeps_tools_scoped(monkeypatch, question, mode):
    script = _use(monkeypatch, Script())
    calls = []

    async def execute(agent, tool, *, input_message, **kwargs):
        calls.append((agent["version_id"], tool["id"], input_message))
        return {"tool_id": tool["id"], "tool_name": tool["name"], "tool_type": "",
                "ok": True, "result": {"value": 1}, "error": ""}

    monkeypatch.setattr(agent_io, "execute_agent_tool", execute)
    state = _state(RunOptions(execution_mode="auto_graph").execution_mode,
                   tools_by_key={"a": [_tool()], "c": [dict(_tool(), id="tool-c")]})
    state["input_message"] = question
    state["runtime_settings"] = {"agent_loop_mode": "legacy"}
    result = await build_runtime_graph().ainvoke(state)
    assert result["execution_mode"] == mode
    assert "자동 선택" in result["final_answer"]
    assert len(script.of("tool_selector")) == 2
    assert sorted(calls) == [("v-a", "tool-x", question), ("v-c", "tool-c", question)]


@pytest.mark.asyncio
async def test_failed_writer_shows_available_research(monkeypatch):
    _use(monkeypatch, Script(fail_workers=["에이전트 C"]))
    result = await build_runtime_graph().ainvoke(_state("research_write"))
    assert "에이전트 A 독립 답변" in result["final_answer"]
    assert "2명의 답변" in result["final_answer"]


@pytest.mark.asyncio
async def test_manager_orders_by_capability_without_changing_tool_bindings(monkeypatch):
    script = _use(monkeypatch, Script(planner='{"mode":"review_write","order":[3,1,2]}'))
    result = await build_runtime_graph().ainvoke(_state("auto_graph"))
    assert result["router_decision"] == ["v-c", "v-a", "v-b"]
    assert result["execution_mode"] == "review_write"
    assert len(script.of("planner")) == 1
    assert "에이전트 B 독립 답변" in result["final_answer"]


@pytest.mark.asyncio
@pytest.mark.parametrize("plan", [
    '{"mode":"review_write","order":[3,3,1]}',
    '{"mode":"review_write","order":[1,2,4]}',
    '{"mode":"review_write","order":[true,2,3]}',
    '{"mode":"unknown","order":[3,2,1]}',
])
async def test_invalid_manager_plan_cannot_change_membership(monkeypatch, plan):
    _use(monkeypatch, Script(planner=plan))
    result = await build_runtime_graph().ainvoke(_state("auto_graph"))
    assert result["execution_mode"] == "draft_review"
    assert result["router_decision"] == ["v-a", "v-b", "v-c"]


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["compare_mode", "majority_vote", "judge", "refine"])
async def test_manager_can_select_independent_workflows(monkeypatch, mode):
    script = _use(monkeypatch, Script(planner='{"mode":"' + mode + '","order":[1,2,3]}'))
    result = await build_runtime_graph().ainvoke(_state("auto_graph"))
    assert result["execution_mode"] == mode
    assert len(script.of("planner")) == 1
    assert len(result["worker_results"]) == 3
    assert "자동 선택" in result["final_answer"]
