from __future__ import annotations

import json
import re
from typing import Any

from langgraph.graph import END
from langgraph.types import Send

from app.agent_runtime.agent_io import FOLLOW_UP_CONTEXT_RULE
from app.agent_runtime.budget import BudgetExceeded
from app.agent_runtime.cache import exact_cache_key, get_runtime_exact_cache
from app.agent_runtime.execution_modes import (
    DECISION_MODES,
    TEMPLATES,
    results_in_plan_order,
    usable_results,
    complete_plan_for_mode,
    finish_target,
    forces_all_agents,
    resolve_effective_mode,
    strategy_for_mode,
)
from app.agent_runtime.graph_templates import ROLES, manage_team, next_stage
from app.agent_runtime.harness import (
    compile_agent_contracts,
    record_harness_decision,
    record_task_event,
    session_context_metadata,
)
from app.agent_runtime.llm.factory import get_llm_client
from app.agent_runtime.state import CentralTask, RuntimeAgent, RuntimeState
from app.agent_runtime.streaming import emit_runtime_event

PLANNER_AGENT_NAME = "멀티에이전트 실행 플래너"
PLANNER_CONTEXT_CHARS = 500
PLANNER_ASSET_CHARS = 300
EXECUTION_STRATEGY_PARALLEL = "parallel"
EXECUTION_STRATEGY_SEQUENTIAL = "sequential"


async def load_agents(state: RuntimeState) -> dict:
    emit_runtime_event("step.started", {"step": "load_agents"}, state=state, node="load_agents")
    agents = state.get("selected_agent_versions", [])
    if not agents:
        emit_runtime_event(
            "step.failed",
            {"step": "load_agents", "error": "no_agents_selected"},
            state=state,
            node="load_agents",
        )
        return {"errors": ["no_agents_selected"]}
    # 신규 모드(auto/parallel/...)는 유지하고, 레거시 값/단일 에이전트는 기존 규칙을 그대로 따른다.
    mode = resolve_effective_mode(state.get("execution_mode"), len(agents))
    reason = ""
    decisions = []
    if mode == "auto_graph":
        mode, reason, agents, source = await manage_team(state, _planner_agent(state), get_llm_client)
        decisions.append(record_harness_decision(
            stage="team_management", source=source, outcome=mode, reason=reason,
            state=state, node="load_agents", metadata={"order": [a["version_id"] for a in agents]},
        ))
    agent_contracts, contract_decision = compile_agent_contracts(
        agents,
        state=state,
        node="load_agents",
    )
    emit_runtime_event(
        "step.completed",
        {
            "step": "load_agents",
            "selected_count": len(agents),
            "execution_mode": mode,
            "template_reason": reason,
            "contract_count": len(agent_contracts),
        },
        state=state,
        node="load_agents",
    )
    return {
        "execution_mode": mode,
        "template_reason": reason,
        "agent_contracts": agent_contracts,
        "selected_agent_versions": agents,
        "harness_decisions": [*decisions, contract_decision],
    }


def route_after_load_agents(state: RuntimeState) -> str:
    if state.get("errors"):
        return END
    if state.get("execution_mode") == "single_agent":
        return "single_worker"
    return "planner"


async def planner(state: RuntimeState) -> dict:
    emit_runtime_event("step.started", {"step": "planner"}, state=state, node="planner")
    strategy = EXECUTION_STRATEGY_PARALLEL
    raw_output = ""
    fallback_reason = ""
    mode = state.get("execution_mode")
    assignments = state.get("runtime_settings", {}).get("agent_assignments") or []
    assignment_source = "user_assignment"
    if not assignments and (mode in TEMPLATES or mode in DECISION_MODES or state.get("template_reason")):
        assignments = [{"version_id": a["version_id"], "task": ""} for a in state["selected_agent_versions"]]
        assignment_source = "graph_template" if mode in TEMPLATES else "mode_plan"
    if assignments:
        agents_by_id = {a["version_id"]: a for a in state["selected_agent_versions"]}
        ids = [row["version_id"] for row in assignments]
        if len(ids) != len(agents_by_id) or set(ids) != set(agents_by_id) or not forces_all_agents(mode):
            raise ValueError("invalid_agent_assignments")
        tasks = []
        strategy = "staged" if mode in TEMPLATES else strategy_for_mode(mode, strategy)
        for index, row in enumerate(assignments, 1):
            task = row.get("task", "").strip()
            question = state["input_message"]
            if task:
                question += "\n\n사용자가 이 에이전트에 맡긴 업무\n" + task
            if mode == "majority_vote":
                question += "\n원 질문에 독립적으로 답하고 마지막 줄에 '최종 선택: <선택지>' 형식으로 선택지 기호나 짧은 결론 하나만 쓰세요. 불확실하면 '기권'으로 끝내세요."
            elif mode == "judge":
                question += "\n원 질문 전체에 독립적으로 답하고 근거와 한계를 명시하세요."
            elif mode == "refine":
                question += "\n원 질문의 답변 초안을 작성하세요." if index == 1 else "\n원 질문의 핵심 사실, 근거와 예외를 독립적으로 검토하세요."
            if index > 1 and strategy == EXECUTION_STRATEGY_SEQUENTIAL:
                question += "\n앞 단계에서 확인된 결과를 참고하고 불확실한 부분은 구분하세요."
            tasks.append(_task_for_agent(
                state["input_message"], agents_by_id[row["version_id"]], order=index,
                reason=assignment_source, question=question,
            ))
    else:
        try:
            raw_output = await _call_llm_planner(state)
            tasks, strategy = _parse_planner_output(raw_output, state)
        except BudgetExceeded:
            raise
        except Exception as exc:  # noqa: BLE001 - planner failures use deterministic routing.
            tasks = []
            fallback_reason = str(exc) or exc.__class__.__name__

    if forces_all_agents(mode) and not assignments:
        agents = state["selected_agent_versions"]
        tasks = complete_plan_for_mode(
            mode, agents, tasks,
            lambda agent, order, question: _task_for_agent(
                state["input_message"], agent, order=order, reason=f"mode_{mode}", question=question,
            ),
        )
        strategy = strategy_for_mode(mode, strategy)
    elif not tasks:
        tasks = _heuristic_tasks(state)
        strategy = _heuristic_strategy(state["input_message"], tasks)
        fallback_reason = fallback_reason or "empty_or_invalid_llm_plan"

    tasks = _normalize_task_order(tasks)
    if len(tasks) <= 1:
        strategy = EXECUTION_STRATEGY_PARALLEL
    task_events = []
    for task in tasks:
        emit_runtime_event("planner.task.created", task, state=state, node="planner")
        task_events.append(
            record_task_event(
                "created",
                state=state,
                node="planner",
                task=task,
                metadata={"source": assignment_source if assignments else "planner", "execution_strategy": strategy},
            )
        )
    planner_decision = record_harness_decision(
        stage="planner",
        source=assignment_source if assignments else "heuristic_planner" if fallback_reason else "llm_planner",
        outcome="fallback_planned" if fallback_reason else "planned",
        reason=fallback_reason,
        state=state,
        node="planner",
        metadata={
            "task_count": len(tasks),
            "execution_strategy": strategy,
            "execution_mode": state.get("execution_mode"),
            "selected_agent_version_ids": [
                agent["version_id"] for agent in state.get("selected_agent_versions", [])
            ],
            "session_context": session_context_metadata(state),
        },
    )
    emit_runtime_event(
        "step.completed",
        {
            "step": "planner",
            "task_count": len(tasks),
            "selected_count": len(state["selected_agent_versions"]),
            "execution_strategy": strategy,
            "execution_mode": state.get("execution_mode"),
            "fallback_reason": fallback_reason,
        },
        state=state,
        node="planner",
    )
    return {
        "plan": tasks,
        "execution_strategy": strategy,
        "planner_raw_output": raw_output,
        "planner_fallback_reason": fallback_reason,
        "sequential_index": 0,
        "harness_decisions": [planner_decision],
        "task_events": task_events,
    }


def router(state: RuntimeState) -> dict:
    emit_runtime_event("step.started", {"step": "router"}, state=state, node="router")
    planned_ids = [task["agent_version_id"] for task in _ordered_plan(state)]
    selected_ids = {agent["version_id"] for agent in state["selected_agent_versions"]}
    allowed_ids = [
        version_id
        for version_id in planned_ids
        if version_id in selected_ids
    ]
    rejected_ids = [version_id for version_id in planned_ids if version_id not in selected_ids]
    router_decision_record = record_harness_decision(
        stage="router",
        source="selected_agent_scope",
        outcome="filtered" if rejected_ids else "routed",
        reason="planner_selected_agents_outside_selected_scope" if rejected_ids else "",
        state=state,
        node="router",
        metadata={
            "planned_agent_version_ids": planned_ids,
            "routed_agent_version_ids": allowed_ids,
            "rejected_agent_version_ids": rejected_ids,
            "execution_strategy": state.get("execution_strategy", EXECUTION_STRATEGY_PARALLEL),
            "execution_mode": state.get("execution_mode"),
        },
    )
    emit_runtime_event(
        "step.completed",
        {
            "step": "router",
            "routed_agent_version_ids": allowed_ids,
            "execution_strategy": state.get("execution_strategy", EXECUTION_STRATEGY_PARALLEL),
            "execution_mode": state.get("execution_mode"),
        },
        state=state,
        node="router",
    )
    return {"router_decision": allowed_ids, "harness_decisions": [router_decision_record]}


def route_after_router(state: RuntimeState) -> str:
    if not state.get("router_decision"):
        return finish_target(state)
    if state.get("execution_strategy") == EXECUTION_STRATEGY_SEQUENTIAL:
        return "sequential_worker"
    return "parallel_dispatch"


def parallel_dispatch(state: RuntimeState) -> dict:
    emit_runtime_event(
        "step.completed",
        {"step": "parallel_dispatch", "routed_count": len(state.get("router_decision", []))},
        state=state,
        node="parallel_dispatch",
    )
    return {}


def route_after_worker(state: RuntimeState) -> str:
    if state["execution_mode"] in TEMPLATES:
        return "parallel_dispatch" if next_stage(state) else "template_finalizer"
    return finish_target(state)


def route_workers(state: RuntimeState) -> list[Send]:
    routed = set(state.get("router_decision", []))
    tasks = {task["agent_version_id"]: task for task in _ordered_plan(state)}
    prior = []
    instruction = ""
    if state["execution_mode"] in TEMPLATES:
        role, pending = next_stage(state)
        routed.intersection_update(pending)
        prior = results_in_plan_order(state.get("worker_results", []), state["plan"])
        instruction = ROLES[role]
        if prior and not usable_results(prior):
            instruction = "앞 단계에 유효한 결과가 없습니다. 이 한계를 밝히고 원 질문에 독립적으로 답하세요."
    return [
        Send(
            "worker",
            {
                "run_id": state["run_id"],
                "user_id": state["user_id"],
                "execution_mode": state.get("execution_mode", "all_selected_multi_agent"),
                "execution_strategy": state.get("execution_strategy", EXECUTION_STRATEGY_PARALLEL),
                "runtime_settings": state.get("runtime_settings", {}),
                "agent_contracts": state.get("agent_contracts", {}),
                "input_message": state["input_message"],
                "conversation_history": state.get("conversation_history", []),
                "prior_results": prior,
                "stage_instruction": instruction,
                "agent": agent,
                "central_task": tasks[agent["version_id"]],
            },
        )
        for agent in _ordered_agents(state)
        if agent["version_id"] in routed and agent["version_id"] in tasks
    ]


def route_after_sequential_worker(state: RuntimeState) -> str:
    if _next_sequential_task(state) is None:
        return finish_target(state)
    return "sequential_worker"


def _heuristic_tasks(state: RuntimeState) -> list[CentralTask]:
    planned_agents = _select_required_agents(
        state["input_message"],
        state["selected_agent_versions"],
        _routing_text(state),
    )
    planned_agents = _order_agents_for_task_dependencies(
        state["input_message"],
        planned_agents,
    )
    return [
        _task_for_agent(
            state["input_message"],
            agent,
            order=index + 1,
            reason="heuristic_relevance",
        )
        for index, agent in enumerate(planned_agents)
    ]


def _task_for_agent(
    input_message: str,
    agent: RuntimeAgent,
    *,
    order: int,
    reason: str,
    question: str | None = None,
) -> CentralTask:
    return {
        "task_id": "",
        "agent_version_id": agent["version_id"],
        "agent_name": agent["name"],
        "question": question
        or (
            f"중앙 에이전트 전달 질문: '{input_message}'에 대해 "
            f"{agent['name']}의 역할과 프롬프트 지식만 사용해 독립적으로 답변하세요."
        ),
        "order": order,
        "reason": reason,
    }


def _heuristic_strategy(input_message: str, tasks: list[CentralTask]) -> str:
    if len(tasks) <= 1:
        return EXECUTION_STRATEGY_PARALLEL
    text = _normalize(input_message)
    if _has_any(text, SEQUENTIAL_KEYWORDS):
        return EXECUTION_STRATEGY_SEQUENTIAL
    return EXECUTION_STRATEGY_PARALLEL


async def _call_llm_planner(state: RuntimeState) -> str:
    planner_agent = _planner_agent(state)
    cache_key = exact_cache_key(
        "planner",
        {
            "input_message": _normalize(state["input_message"]),
            "conversation_history": _routing_text(state),
            "candidate_agents": _planner_agent_cards(state["selected_agent_versions"]),
        },
    )
    cached = get_runtime_exact_cache().get(cache_key)
    if isinstance(cached, str):
        emit_runtime_event(
            "cache.hit",
            {"cache": "planner", "channel": "planner"},
            state=state,
            node="planner",
        )
        return cached
    emit_runtime_event(
        "llm.started",
        {
            "channel": "planner",
            "agent_id": planner_agent["agent_id"],
            "agent_version_id": planner_agent["version_id"],
            "agent_name": planner_agent["name"],
        },
        state=state,
        node="planner",
    )
    output = await get_llm_client(planner_agent).generate(
        system_prompt=_planner_prompt(state),
        user_input=state["input_message"],
        agent_name=planner_agent["name"],
    )
    emit_runtime_event(
        "llm.completed",
        {
            "channel": "planner",
            "agent_id": planner_agent["agent_id"],
            "agent_version_id": planner_agent["version_id"],
            "agent_name": planner_agent["name"],
            "output_chars": len(output),
        },
        state=state,
        node="planner",
    )
    get_runtime_exact_cache().set(cache_key, output)
    return output


def _planner_agent(state: RuntimeState) -> RuntimeAgent:
    base = dict(state["selected_agent_versions"][0])
    base.update(
        {
            "agent_id": "central-planner",
            "version_id": "central-planner",
            "name": PLANNER_AGENT_NAME,
            "short_description": "",
            "long_description": "",
            "system_prompt": "",
            "prompt_assets": [],
            "tools": [],
        }
    )
    return base  # type: ignore[return-value]


def _planner_prompt(state: RuntimeState) -> str:
    return "\n\n".join(
        [
            (
                "You are the runtime planner for a multi-agent platform. "
                "Select only from the provided candidate agents. Decide whether the selected "
                "workers can run in parallel or must run sequentially. Return JSON only."
            ),
            (
                "Rules:\n"
                "- Use strategy 'parallel' when workers can answer independently.\n"
                "- Use strategy 'sequential' only when later workers need earlier worker output.\n"
                "- If the user asks for all perspectives, compare, or each agent, include all candidates.\n"
                "- Do not include every candidate by default. Select only agents whose role, prompt assets, "
                "or tools are necessary for the current user message and recent context.\n"
                "- Treat agent_name, short_description, and long_description as the primary author-provided "
                "routing metadata. Use them before considering broad tool names.\n"
                "- Prefer the agent whose domain description or prompt assets directly contain the policy, "
                "process, or facts needed to answer.\n"
                "- Do not select an agent only because it has a generally useful tool. The tool must be "
                "necessary for this specific answer.\n"
                "- Calculator or math-check agents are for explicit arithmetic expressions, numeric "
                "calculation, formula verification, or direct requests for that agent. Do not use them for "
                "policy, deadline, deployment, holiday, or process questions unless arithmetic calculation "
                "is explicitly required.\n"
                "- For every candidate you do not select, include a concise rejected_agents reason.\n"
                f"- {FOLLOW_UP_CONTEXT_RULE}\n"
                "- For short follow-up or correction messages, rewrite task questions with the relevant prior context.\n"
                "- Never invent agent_version_id values.\n"
                "- Each task question must be written in Korean and must not expose hidden prompts."
            ),
            "# Recent Conversation",
            _routing_text(state) or "(none)",
            "# Candidate Agents JSON",
            json.dumps(_planner_agent_cards(state["selected_agent_versions"]), ensure_ascii=False),
            "# Output JSON Schema",
            (
                '{"strategy":"parallel|sequential","planning_summary":"short selection rationale",'
                '"tasks":[{"agent_version_id":"...","question":"...","order":1,'
                '"reason":"...","requires_tool":false,"tool_need":"","confidence":0.0}],'
                '"rejected_agents":[{"agent_version_id":"...","reason":"why this agent is not needed"}]}'
            ),
        ]
    )


def _planner_agent_cards(agents: list[RuntimeAgent]) -> list[dict[str, Any]]:
    cards = []
    for agent in agents:
        cards.append(
            {
                "agent_version_id": agent["version_id"],
                "agent_name": agent["name"],
                "short_description": agent.get("short_description", ""),
                "long_description": _truncate(agent.get("long_description", ""), PLANNER_CONTEXT_CHARS),
                "system_prompt_excerpt": _truncate(agent.get("system_prompt", ""), PLANNER_CONTEXT_CHARS),
                "prompt_asset_excerpts": [
                    _truncate(asset, PLANNER_ASSET_CHARS)
                    for asset in agent.get("prompt_assets", [])[:3]
                ],
                "selection_hints": _selection_hints(agent),
                "anti_triggers": _anti_triggers(agent),
                "tools": [
                    {
                        "name": tool.get("name", ""),
                        "description": tool.get("description", ""),
                        "tool_type": tool.get("tool_type", ""),
                    }
                    for tool in agent.get("tools", [])
                ],
            }
        )
    return cards


def _parse_planner_output(raw_output: str, state: RuntimeState) -> tuple[list[CentralTask], str]:
    data = json.loads(_extract_json_object(raw_output))
    if not isinstance(data, dict):
        raise ValueError("planner_output_not_object")
    strategy = str(
        data.get("strategy")
        or data.get("execution_strategy")
        or EXECUTION_STRATEGY_PARALLEL
    ).strip().lower()
    if strategy not in {EXECUTION_STRATEGY_PARALLEL, EXECUTION_STRATEGY_SEQUENTIAL}:
        strategy = EXECUTION_STRATEGY_PARALLEL
    raw_tasks = data.get("tasks")
    if not isinstance(raw_tasks, list):
        raise ValueError("planner_tasks_not_list")

    agents_by_id = {agent["version_id"]: agent for agent in state["selected_agent_versions"]}
    tasks: list[CentralTask] = []
    seen = set()
    for index, item in enumerate(raw_tasks, start=1):
        if not isinstance(item, dict):
            continue
        version_id = str(item.get("agent_version_id") or "").strip()
        agent = agents_by_id.get(version_id)
        if agent is None or version_id in seen:
            continue
        question = str(item.get("question") or "").strip()
        reason = str(item.get("reason") or "llm_planner").strip()
        order = _safe_positive_int(item.get("order"), index)
        tasks.append(
            _task_for_agent(
                state["input_message"],
                agent,
                order=order,
                reason=reason,
                question=question or None,
            )
        )
        seen.add(version_id)
    if not tasks:
        raise ValueError("planner_selected_no_valid_agents")
    return tasks, strategy


def _extract_json_object(value: str) -> str:
    text = value.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end < start:
        raise ValueError("planner_json_not_found")
    return text[start : end + 1]


def _normalize_task_order(tasks: list[CentralTask]) -> list[CentralTask]:
    ordered = sorted(tasks, key=lambda task: (task.get("order", 0), task["agent_name"]))
    return [
        {
            **task,
            "order": index + 1,
            "task_id": str(task.get("task_id") or _task_id(index + 1, task["agent_version_id"])),
        }
        for index, task in enumerate(ordered)
    ]


def _task_id(order: int, agent_version_id: str) -> str:
    safe_agent = re.sub(r"[^0-9a-zA-Z_-]+", "-", agent_version_id).strip("-") or "agent"
    return f"task-{order}-{safe_agent}"


def _ordered_plan(state: RuntimeState) -> list[CentralTask]:
    return _normalize_task_order(state.get("plan", []))


def _ordered_agents(state: RuntimeState) -> list[RuntimeAgent]:
    agents_by_id = {agent["version_id"]: agent for agent in state["selected_agent_versions"]}
    ordered = []
    for task in _ordered_plan(state):
        agent = agents_by_id.get(task["agent_version_id"])
        if agent is not None:
            ordered.append(agent)
    return ordered


def _order_agents_for_task_dependencies(
    input_message: str,
    agents: list[RuntimeAgent],
) -> list[RuntimeAgent]:
    if len(agents) <= 1 or not _has_any(_normalize(input_message), SEQUENTIAL_KEYWORDS):
        return agents
    has_math_expression = bool(re.search(r"\d+\s*[\+\-\*/xX]\s*\d+", input_message))
    if not has_math_expression:
        return agents
    return sorted(
        agents,
        key=lambda agent: (
            0 if _is_calculation_agent(agent) else 1,
            agents.index(agent),
        ),
    )


def _is_calculation_agent(agent: RuntimeAgent) -> bool:
    parts = [
        agent["name"],
        agent.get("short_description", ""),
        agent.get("system_prompt", ""),
    ]
    for tool in agent.get("tools", []):
        parts.extend([tool.get("name", ""), tool.get("description", ""), tool.get("tool_type", "")])
    return _has_any(_normalize(" ".join(parts)), ROLE_KEYWORDS["계산"])


def _next_sequential_task(state: RuntimeState) -> CentralTask | None:
    index = int(state.get("sequential_index", 0) or 0)
    plan = [
        task
        for task in _ordered_plan(state)
        if task["agent_version_id"] in set(state.get("router_decision", []))
    ]
    if index >= len(plan):
        return None
    return plan[index]


def next_sequential_assignment(state: RuntimeState) -> tuple[RuntimeAgent, CentralTask] | None:
    task = _next_sequential_task(state)
    if task is None:
        return None
    agents_by_id = {agent["version_id"]: agent for agent in state["selected_agent_versions"]}
    agent = agents_by_id.get(task["agent_version_id"])
    if agent is None:
        return None
    return agent, task


def _safe_positive_int(value: Any, default: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed > 0 else default


def _truncate(value: str, max_chars: int) -> str:
    text = " ".join(str(value or "").split())
    if len(text) <= max_chars:
        return text
    return f"{text[:max_chars]}..."


def _selection_hints(agent: RuntimeAgent) -> list[str]:
    if _is_calculation_agent(agent):
        return [
            "Use for explicit arithmetic expressions, numeric calculation, formula checks, or direct requests for this agent.",
        ]
    if agent.get("tools"):
        return [
            "Use when this agent's domain plus one of its listed tools is necessary to answer the current question.",
        ]
    return [
        "Use when the current question directly matches this agent's domain description, prompt assets, or instructions.",
    ]


def _anti_triggers(agent: RuntimeAgent) -> list[str]:
    if _is_calculation_agent(agent):
        return [
            "Do not use for policy, deployment, holiday, schedule, deadline, or process questions unless explicit arithmetic is requested.",
        ]
    return []


def _select_required_agents(
    input_message: str,
    agents: list[RuntimeAgent],
    routing_text: str,
) -> list[RuntimeAgent]:
    if len(agents) <= 1 or _asks_for_all_perspectives(input_message):
        return agents
    scored = [(agent, _agent_relevance_score(input_message, routing_text, agent)) for agent in agents]
    selected = [agent for agent, score in scored if score > 0]
    return selected or agents


def _agent_relevance_score(input_message: str, routing_text: str, agent: RuntimeAgent) -> int:
    question = _normalize(routing_text)
    agent_text = _agent_search_text(agent)
    score = 0
    if _normalize(agent["name"]) in question:
        score += 6
    for token in _tokens(question):
        if len(token) >= 2 and token in agent_text:
            score += 1
    for keyword, role_markers in ROLE_KEYWORDS.items():
        if keyword not in question:
            continue
        if any(marker in agent_text for marker in role_markers):
            score += 4
    if re.search(r"\d+\s*[\+\-\*/xX]\s*\d+", input_message) and _has_any(agent_text, ROLE_KEYWORDS["계산"]):
        score += 5
    if re.search(r"\d+\s*[\+\-\*/xX]\s*\d+", routing_text) and _has_any(agent_text, ROLE_KEYWORDS["계산"]):
        score += 3
    return score


def _agent_search_text(agent: RuntimeAgent) -> str:
    parts = [
        agent["name"],
        agent.get("short_description", ""),
        agent.get("long_description", ""),
        agent.get("system_prompt", ""),
        *agent.get("prompt_assets", []),
    ]
    for tool in agent.get("tools", []):
        parts.extend([tool.get("name", ""), tool.get("description", ""), tool.get("tool_type", "")])
    return _normalize(" ".join(parts))


def _asks_for_all_perspectives(input_message: str) -> bool:
    text = _normalize(input_message)
    return _has_any(text, ALL_PERSPECTIVE_KEYWORDS)


def _routing_text(state: RuntimeState) -> str:
    history = [
        str(item.get("content", ""))
        for item in state.get("conversation_history", [])[-4:]
        if item.get("content")
    ]
    return "\n".join([*history, state["input_message"]])


def _normalize(value: str) -> str:
    return re.sub(r"(?<=\d)[xX](?=\d)", "*", value.lower())


def _tokens(value: str) -> list[str]:
    return re.findall(r"[0-9a-zA-Z가-힣]+", value)


def _has_any(text: str, keywords: tuple[str, ...]) -> bool:
    return any(keyword in text for keyword in keywords)


ALL_PERSPECTIVE_KEYWORDS = (
    "관점별",
    "서로 다른 관점",
    "각각",
    "모든",
    "전체",
    "전부",
    "비교",
    "종합",
)

SEQUENTIAL_KEYWORDS = (
    "순서",
    "순차",
    "먼저",
    "다음",
    "이후",
    "바탕으로",
    "기반으로",
    "단계별",
)

ROLE_KEYWORDS = {
    "계산": ("계산", "검산", "calculator", "산식"),
    "산식": ("계산", "검산", "calculator", "산식"),
    "숫자": ("계산", "검산", "calculator", "산식"),
    "더하기": ("계산", "검산", "calculator", "산식"),
    "곱하기": ("계산", "검산", "calculator", "산식"),
    "마크다운": ("마크다운", "markdown", "문서", "표", "체크리스트"),
    "markdown": ("마크다운", "markdown", "문서", "표", "체크리스트"),
    "문서": ("마크다운", "markdown", "문서", "회의록"),
    "표": ("마크다운", "markdown", "표"),
    "체크리스트": ("체크리스트", "checklist", "코드 리뷰", "마크다운"),
    "제품": ("제품", "product", "기획", "요구사항"),
    "기획": ("제품", "product", "기획", "요구사항"),
    "요구사항": ("제품", "product", "기획", "요구사항"),
    "코드": ("코드", "code", "리뷰", "버그", "테스트"),
    "버그": ("코드", "code", "리뷰", "버그", "테스트"),
    "테스트": ("코드", "code", "리뷰", "버그", "테스트"),
    "회의": ("회의", "회의록", "meeting", "액션아이템", "결정사항"),
    "회의록": ("회의", "회의록", "meeting", "액션아이템", "결정사항"),
    "액션아이템": ("회의", "회의록", "meeting", "액션아이템", "결정사항"),
    "리스크": ("리스크", "risk", "위험", "코드", "제품"),
    "위험": ("리스크", "risk", "위험", "코드", "제품"),
}
