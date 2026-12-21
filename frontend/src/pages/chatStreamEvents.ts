export type StreamEvent = {
  event: string;
  seq?: number;
  timestamp?: string;
  step?: string;
  node?: string;
  agent_name?: string;
  tool_name?: string;
  tool_type?: string;
  operation?: string;
  verified?: boolean;
  match_count?: number;
  status?: string;
  error?: string;
  ok?: boolean;
  elapsed_ms?: number;
  input_preview?: string;
  input_truncated?: boolean;
  output_preview?: string;
  output_truncated?: boolean;
};

export function toStreamEvent(event: string, data: Record<string, unknown>): StreamEvent {
  return {
    event,
    seq: Number(data.seq ?? 0) || undefined,
    timestamp: typeof data.timestamp === "string" ? data.timestamp : undefined,
    step: typeof data.step === "string" ? data.step : undefined,
    node: typeof data.node === "string" ? data.node : undefined,
    agent_name: typeof data.agent_name === "string" ? data.agent_name : undefined,
    tool_type: typeof data.tool_type === "string" ? data.tool_type : undefined,
    operation: typeof data.operation === "string" ? data.operation : undefined,
    verified: typeof data.verified === "boolean" ? data.verified : undefined,
    match_count: typeof data.match_count === "number" ? data.match_count : undefined,
    tool_name: typeof data.tool_name === "string" ? data.tool_name : undefined,
    status: typeof data.status === "string" ? data.status : undefined,
    error: typeof data.error === "string" ? data.error : undefined,
    ok: typeof data.ok === "boolean" ? data.ok : undefined,
    elapsed_ms: typeof data.elapsed_ms === "number" ? data.elapsed_ms : undefined,
    input_preview: typeof data.input_preview === "string" ? data.input_preview : undefined,
    input_truncated: typeof data.input_truncated === "boolean" ? data.input_truncated : undefined,
    output_preview: typeof data.output_preview === "string" ? data.output_preview : undefined,
    output_truncated: typeof data.output_truncated === "boolean" ? data.output_truncated : undefined,
  };
}

export function appendVisibleStreamEvent(items: StreamEvent[], event: StreamEvent) {
  if (["token.delta", "agent.token.delta", "heartbeat"].includes(event.event)) return items;
  return [...items, event].slice(-80);
}

export function formatStreamEvent(event: StreamEvent) {
  if (event.event === "token.delta") return "답변 스트리밍";
  if (event.event === "agent.token.delta") return `${event.agent_name ?? "에이전트"} 초안 수신`;
  if (event.event === "run.created") return "실행 준비 중";
  if (event.event === "run.started") return "실행 시작";
  if (event.event === "run.completed") return "완료";
  if (event.event === "llm.started") return `${event.agent_name ?? "모델"} 호출`;
  if (event.event === "llm.completed") return `${event.agent_name ?? "모델"} 응답 완료`;
  if (event.event === "planner.task.created") return `${event.agent_name ?? "에이전트"} 작업 배정`;
  if (event.event === "guardrail.checked") return "가드레일 검사";
  if (event.event === "step.started") return `${stepLabel(event.step ?? event.node ?? "단계")} 시작`;
  if (event.event === "step.completed") return `${stepLabel(event.step ?? event.node ?? "단계")} 완료`;
  if (event.event === "tool.started") return `${event.tool_name ?? "툴"} 실행`;
  if (event.event === "tool.completed") {
    const elapsed = typeof event.elapsed_ms === "number" ? ` · ${event.elapsed_ms}ms` : "";
    return `${event.tool_name ?? "툴"} ${event.ok === false ? "실패" : "완료"}${elapsed}`;
  }
  if (event.event === "guardrail.blocked") return "가드레일 차단";
  if (event.event === "run.failed") return event.status === "cancelled" ? "취소됨" : "실패";
  if (event.event === "heartbeat") return "연결 유지";
  return event.event;
}

function stepLabel(stepType: string) {
  const labels: Record<string, string> = {
    input_guardrail: "입력 가드레일",
    load_agents: "에이전트 로드",
    planner: "플래너",
    router: "라우터",
    worker: "작업 에이전트",
    parallel_dispatch: "병렬 작업 배정",
    sequential_worker: "순차 작업",
    compare_finalizer: "개별 답변 정리",
    debate_critique: "상호 검토",
    single_worker: "단일 에이전트",
    template_finalizer: "협업 결과 정리",
    decision_finalizer: "투표·심사 결과 확인",
    synthesizer: "응답 통합",
    output_guardrail: "출력 가드레일",
    persist_result: "결과 저장",
  };
  return labels[stepType] ?? stepType;
}
