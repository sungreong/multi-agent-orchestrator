from unittest.mock import AsyncMock

import pytest
from test_execution_modes import Script, _ScriptedClient, _state, _use

from app.agent_runtime import decision_nodes
from app.agent_runtime.cache import clear_runtime_exact_cache
from app.agent_runtime.graph import build_runtime_graph
from app.schemas.chat import AssignedRunOptions


@pytest.fixture(autouse=True)
def _clear():
    clear_runtime_exact_cache()
    yield
    clear_runtime_exact_cache()


def test_vote_counts_one_per_version_and_requires_full_quorum():
    def vote(key, choice):
        return {"agent_version_id": key, "output": "근거\n최종 선택: " + choice}

    a, b, c = vote("a", "7일"), vote("b", "30일"), vote("c", "7일")
    tally = decision_nodes.tally
    assert tally([a, a, b], 3)[1] == "no_majority"
    assert tally([a, b, c], 4)[1] == "no_majority"
    assert tally([a, b, dict(c, insufficient_evidence=True)], 3)[1] == "no_majority"
    assert tally([a, vote("c", "30일\n최종 선택: 7일")], 3)[1] == "no_majority"
    assert "7일 2표" in tally([a, b, c], 3)[0]


@pytest.mark.asyncio
@pytest.mark.parametrize(("mode", "responses", "expected"), [
    ("majority_vote", [], "과반 없음"),
    ("judge", ['{"winner":1}', '{"winner":3}'], "두 번의 심사"),
    ("judge", ['{"winner":1}', '{"winner":1}'], "개별 답변"),
    ("judge", ['{"winner":true}'], "개별 답변"),
    ("judge", ["bad json"], "개별 답변"),
    ("refine", ['{"pass":true}'], "초안 유지"),
    ("refine", ['{"pass":false,"feedback":"근거 추가"}', '{"answer":"근거 보완 완료"}'], "근거 보완 완료"),
    ("refine", ['{"pass":false,"feedback":"수정"}', RuntimeError("failed")], "개별 답변"),
])
async def test_decision_graph(monkeypatch, mode, responses, expected):
    script = _use(monkeypatch, Script())
    ask = AsyncMock(side_effect=responses)
    monkeypatch.setattr(decision_nodes, "_ask", ask)
    options = AssignedRunOptions(
        execution_mode=mode,
        selected_agent_version_ids=["v-a", "v-b", "v-c"],
        agent_assignments=[{"version_id": "v-" + k, "task": ""} for k in "cab"],
    )
    state = _state(mode)
    state["runtime_settings"] = options.model_dump()
    result = await build_runtime_graph().ainvoke(state)
    assert expected in result["final_answer"]
    assert len(script.of("worker")) == 3
    assert not script.of("planner") and not script.of("synthesizer")
    assert ask.await_count == len(responses)
    if expected in ("초안 유지", "두 번의 심사"):
        assert "에이전트 C 독립 답변" in result["final_answer"]
        assert "에이전트 B 독립 답변" not in result["final_answer"]
    if expected == "근거 보완 완료":
        assert [call.args[1]["version_id"] for call in ask.await_args_list] == ["v-a", "v-c"]


@pytest.mark.asyncio
async def test_refine_without_author_preserves_other_results(monkeypatch):
    script = _use(monkeypatch, Script(fail_workers=["에이전트 A"]))
    result = await build_runtime_graph().ainvoke(_state("refine"))
    assert "개별 결과" in result["final_answer"]
    assert "에이전트 B 독립 답변" in result["final_answer"]
    assert not script.of("planner")


@pytest.mark.asyncio
async def test_vote_graph_uses_valid_votes_despite_failed_peer(monkeypatch):
    script = _use(monkeypatch, Script(fail_workers=["에이전트 C"]))

    original = _ScriptedClient.generate_stream

    async def vote(self, **kwargs):
        async for token in original(self, **kwargs):
            yield token
        yield "\n최종 선택: B"

    monkeypatch.setattr(_ScriptedClient, "generate_stream", vote)
    result = await build_runtime_graph().ainvoke(_state("majority_vote"))
    assert "과반 선택 · B" in result["final_answer"]
    assert "B 2표" in result["final_answer"]
    assert "미응답 1명" in result["final_answer"]
    assert all("최종 선택" in call["prompt"] for call in script.of("worker"))
    assert not script.of("planner") and not script.of("synthesizer")
