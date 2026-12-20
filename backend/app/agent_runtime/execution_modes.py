from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import Any

from app.agent_runtime.harness import record_harness_decision, record_task_event
from app.agent_runtime.state import CentralTask, RuntimeAgent, WorkerResult
from app.agent_runtime.streaming import emit_runtime_event

# 기존 모드 (동작 변경 없음)
MODE_SINGLE_AGENT = "single_agent"
MODE_ALL_SELECTED = "all_selected_multi_agent"

# 신규 오케스트레이션 모드
MODE_AUTO = "auto"
MODE_PARALLEL = "parallel"
MODE_SEQUENTIAL = "sequential"
MODE_COMPARE = "compare_mode"
MODE_DEBATE = "debate"
MODE_SYNTHESIZE = "synthesize"

TEMPLATES = frozenset({"research_write", "draft_review", "review_write"})
DECISION_MODES = frozenset({"majority_vote", "judge", "refine"})
ORCHESTRATED_MODES = TEMPLATES | DECISION_MODES | frozenset(
    {"auto_graph", MODE_AUTO, MODE_PARALLEL, MODE_SEQUENTIAL, MODE_COMPARE, MODE_DEBATE, MODE_SYNTHESIZE}
)
# 플래너의 부분 선택을 무시하고 허용된 선택 에이전트 전체를 실행하는 모드
ALL_AGENT_MODES = ORCHESTRATED_MODES - {MODE_AUTO, "auto_graph"}

STRATEGY_PARALLEL = "parallel"
STRATEGY_SEQUENTIAL = "sequential"

WORKER_FAILED_PREFIX = "worker_failed:"
MAX_FAILURE_REASON_CHARS = 200

TaskFactory = Callable[[RuntimeAgent, int, str | None], CentralTask]


def is_orchestrated_mode(mode: Any) -> bool:
    return isinstance(mode, str) and mode in ORCHESTRATED_MODES


def forces_all_agents(mode: Any) -> bool:
    return isinstance(mode, str) and mode in ALL_AGENT_MODES


def resolve_effective_mode(requested: Any, agent_count: int) -> str:
    """load_agents에서 사용할 실제 실행 모드를 결정한다. 레거시 규칙은 그대로 유지한다."""
    if agent_count == 1:
        return MODE_SINGLE_AGENT
    if is_orchestrated_mode(requested):
        return str(requested)
    return MODE_ALL_SELECTED


def strategy_for_mode(mode: Any, planned_strategy: str) -> str:
    if mode == MODE_SEQUENTIAL:
        return STRATEGY_SEQUENTIAL
    if forces_all_agents(mode):
        # parallel / compare_mode / debate / synthesize 는 독립 실행이 1단계다.
        return STRATEGY_PARALLEL
    return planned_strategy


def complete_plan_for_mode(
    mode: Any,
    agents: Sequence[RuntimeAgent],
    planned: Sequence[CentralTask],
    task_factory: TaskFactory,
) -> list[CentralTask]:
    """플래너 위임 질문을 재사용하되, 허용된 선택 에이전트 전체에 대한 task를 보장한다.

    - 플래너가 만든 task 중 선택 범위 밖 에이전트는 버린다.
    - 플래너가 빠뜨린 에이전트는 기본 위임 질문으로 채운다.
    - sequential 은 플래너 순서를 우선하고 나머지는 선택 순서로 뒤에 붙인다.
    - 그 외 모드는 사용자 선택 순서를 고정해 결과 순서를 예측 가능하게 한다.
    """
    planned_by_id: dict[str, CentralTask] = {}
    for task in planned:
        version_id = task.get("agent_version_id", "")
        if version_id and version_id not in planned_by_id:
            planned_by_id[version_id] = task

    selection_order = [agent["version_id"] for agent in agents]
    if mode == MODE_SEQUENTIAL:
        ordered_ids = [
            version_id
            for version_id in sorted(
                (vid for vid in selection_order if vid in planned_by_id),
                key=lambda vid: planned_by_id[vid].get("order", 0),
            )
        ]
        ordered_ids += [vid for vid in selection_order if vid not in planned_by_id]
    else:
        ordered_ids = list(selection_order)

    agents_by_id = {agent["version_id"]: agent for agent in agents}
    completed: list[CentralTask] = []
    for index, version_id in enumerate(ordered_ids, start=1):
        existing = planned_by_id.get(version_id)
        if existing is not None:
            completed.append({**existing, "order": index})
            continue
        completed.append(task_factory(agents_by_id[version_id], index, None))
    for task in completed:
        if not task.get("reason") or task["reason"] == "heuristic_relevance":
            task["reason"] = f"mode_{mode}"
    return completed


def failed_worker_result(
    agent: RuntimeAgent,
    central_task: CentralTask,
    exc: BaseException,
    *,
    state: Mapping[str, Any],
    node: str,
    model_config: dict | None = None,
) -> WorkerResult:
    """워커 예외를 WorkerResult 스키마 그대로의 실패 결과로 변환한다 (부분 실패 허용)."""
    reason = (str(exc) or exc.__class__.__name__)[:MAX_FAILURE_REASON_CHARS]
    emit_runtime_event(
        "step.failed",
        {
            "step": node,
            "agent_id": agent["agent_id"],
            "agent_version_id": agent["version_id"],
            "agent_name": agent["name"],
            "error": reason,
            "partial_failure": True,
        },
        state=state,
        node=node,
    )
    decision = record_harness_decision(
        stage="worker_failure",
        source="execution_mode_guard",
        outcome="failed",
        reason=reason,
        state=state,
        node=node,
        agent=agent,
        task=central_task,
        metadata={"execution_mode": state.get("execution_mode")},
    )
    task_event = record_task_event(
        "failed",
        state=state,
        node=node,
        task=central_task,
        agent=agent,
        reason=reason,
    )
    return {
        "agent_version_id": agent["version_id"],
        "agent_name": agent["name"],
        "central_task": central_task["question"],
        "output": "",
        "tool_results": [],
        "tool_selection": {"selection_engine": "none", "selected_tool_ids": [], "rejected_tools": []},
        "model_config": model_config or {},
        "execution_engine": "legacy",
        "insufficient_evidence": True,
        "evidence": [],
        "application_outputs": {"tool_ai_suggestion_parse_status": "missing"},
        "agent_loop_fallback_reason": f"{WORKER_FAILED_PREFIX}{reason}",
        "harness_decisions": [decision],
        "task_events": [task_event],
        "permission_decisions": [],
    }


def is_failed_result(result: Mapping[str, Any]) -> bool:
    return str(result.get("agent_loop_fallback_reason") or "").startswith(WORKER_FAILED_PREFIX)


def usable_results(results: Sequence[Mapping[str, Any]]) -> list[Mapping[str, Any]]:
    return [
        item
        for item in results
        if not is_failed_result(item) and not item.get("insufficient_evidence") and str(item.get("output") or "").strip()
    ]


def results_in_plan_order(
    results: Sequence[WorkerResult],
    plan: Sequence[CentralTask],
) -> list[WorkerResult]:
    order = {task["agent_version_id"]: task.get("order", 0) for task in plan}
    return sorted(results, key=lambda item: order.get(item.get("agent_version_id", ""), 10**6))


def finish_target(state: Mapping[str, Any]) -> str:
    """워커 단계 이후 이동할 노드. 레거시 모드는 항상 synthesizer."""
    mode = state.get("execution_mode")
    if mode in DECISION_MODES:
        return "decision_finalizer"
    if mode == MODE_COMPARE:
        return "compare_finalizer"
    if mode == MODE_DEBATE:
        return "debate_critique"
    return "synthesizer"
