from __future__ import annotations

from langgraph.graph import END, START, StateGraph

from app.agent_runtime.guardrail_nodes import (
    input_guardrail,
    output_guardrail,
    persist_result,
    should_continue_after_input,
)
from app.agent_runtime.routing_nodes import (
    load_agents,
    parallel_dispatch,
    planner,
    route_after_load_agents,
    route_after_router,
    route_after_sequential_worker,
    route_workers,
    router,
)
from app.agent_runtime.state import RuntimeState
from app.agent_runtime.worker_nodes import sequential_worker, single_worker, synthesizer, worker


def build_runtime_graph():
    graph = StateGraph(RuntimeState)
    graph.add_node("input_guardrail", input_guardrail)
    graph.add_node("load_agents", load_agents)
    graph.add_node("single_worker", single_worker)
    graph.add_node("planner", planner)
    graph.add_node("router", router)
    graph.add_node("parallel_dispatch", parallel_dispatch)
    graph.add_node("worker", worker)
    graph.add_node("sequential_worker", sequential_worker)
    graph.add_node("synthesizer", synthesizer)
    graph.add_node("output_guardrail", output_guardrail)
    graph.add_node("persist_result", persist_result)

    graph.add_edge(START, "input_guardrail")
    graph.add_conditional_edges("input_guardrail", should_continue_after_input, ["load_agents", END])
    graph.add_conditional_edges("load_agents", route_after_load_agents, ["single_worker", "planner", END])
    graph.add_edge("single_worker", "output_guardrail")
    graph.add_edge("planner", "router")
    graph.add_conditional_edges(
        "router",
        route_after_router,
        ["parallel_dispatch", "sequential_worker", "synthesizer"],
    )
    graph.add_conditional_edges("parallel_dispatch", route_workers, ["worker"])
    graph.add_edge("worker", "synthesizer")
    graph.add_conditional_edges(
        "sequential_worker",
        route_after_sequential_worker,
        ["sequential_worker", "synthesizer"],
    )
    graph.add_edge("synthesizer", "output_guardrail")
    graph.add_edge("output_guardrail", "persist_result")
    graph.add_edge("persist_result", END)
    return graph.compile()
