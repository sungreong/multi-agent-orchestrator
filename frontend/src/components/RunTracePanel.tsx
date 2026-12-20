import {
  Activity,
  Bot,
  CheckCircle2,
  CircleDot,
  Clock3,
  MessageSquare,
  Route,
  ShieldAlert,
  Wrench,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import type { RunTrace } from "../types/domain";
import { CopyTextButton } from "./CopyTextButton";

type TraceStep = RunTrace["steps"][number];

type LiveEvent = {
  event: string;
  seq?: number;
  step?: string;
  node?: string;
  agent_name?: string;
  tool_name?: string;
  status?: string;
  error?: string;
  ok?: boolean;
  elapsed_ms?: number;
  input_preview?: string;
  input_truncated?: boolean;
  output_preview?: string;
  output_truncated?: boolean;
};

type Props = {
  trace: RunTrace | null;
  liveEvents?: LiveEvent[];
  agentDrafts?: Record<string, string>;
};

export function RunTracePanel({ trace, liveEvents = [], agentDrafts = {} }: Props) {
  if (!trace) {
    return (
      <div className="space-y-4">
        <TraceHeader title="실시간 실행" status={liveEvents.length ? "running" : "waiting"} />
        <LiveTrace events={liveEvents} agentDrafts={agentDrafts} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <TraceHeader title="Trace" status={trace.run.status} subtitle={trace.run.id} />
      {liveEvents.length ? <LiveTrace events={liveEvents} agentDrafts={agentDrafts} compact /> : null}

      <section className="space-y-2">
        <SectionTitle icon={<Bot size={14} />} label="Agents" count={trace.agents.length} />
        {trace.agents.map((agent) => {
          const snapshot = agent.snapshot_json as {
            agent_name?: string;
            agent_version_number?: number;
            model_name?: string;
            temperature?: number;
            max_output_tokens?: number;
            runtime_model?: {
              effective_model_provider?: string;
              effective_model_name?: string;
              declared_model_name?: string;
              model_override_applied?: boolean;
            };
            tools?: Array<{ tool_name?: string; tool_version_number?: number }>;
          };
          const runtimeModel = snapshot.runtime_model;
          return (
            <div key={agent.id} className="border border-slate-200 bg-white p-3 text-xs" style={{ borderRadius: 8 }}>
              <div className="flex min-w-0 items-center justify-between gap-2">
                <strong className="truncate text-sm text-slate-900">{snapshot.agent_name ?? agent.agent_version_id.slice(0, 8)}</strong>
                <StatusPill label={`v${snapshot.agent_version_number ?? "?"} · ${agent.status}`} />
              </div>
              <div className="mt-1 truncate text-slate-500">
                {snapshot.model_name ?? "model"} · temp {snapshot.temperature ?? "?"} · max {snapshot.max_output_tokens ?? "?"} · execution #{agent.execution_order + 1}
              </div>
              {runtimeModel?.model_override_applied ? (
                <div className="mt-1 truncate text-slate-500">
                  runtime {runtimeModel.effective_model_provider}/{runtimeModel.effective_model_name}
                </div>
              ) : null}
              {snapshot.tools?.length ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {snapshot.tools.map((tool, index) => (
                    <span key={`${tool.tool_name ?? "tool"}-${index}`} className="inline-flex max-w-full items-center gap-1 border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600" style={{ borderRadius: 999 }}>
                      <Wrench size={12} /> <span className="truncate">{tool.tool_name ?? "tool"} v{tool.tool_version_number ?? "?"}</span>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </section>

      <section className="space-y-2">
        <SectionTitle icon={<Clock3 size={14} />} label="Steps" count={trace.steps.length} />
        {trace.steps.map((step) => <TraceStepCard key={step.id} step={step} />)}
      </section>
    </div>
  );
}

function TraceStepCard({ step }: { step: TraceStep }) {
  const metadataText = formatMetadata(step.metadata_json);
  return (
    <div className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">
          <strong className="block truncate text-sm text-slate-900">{stepLabel(step.step_type)}</strong>
          <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-400">
            {step.agent_version_id ? <span className="break-all">agent {step.agent_version_id.slice(0, 8)}</span> : null}
            {typeof step.latency_ms === "number" && step.latency_ms > 0 ? <span>{step.latency_ms}ms</span> : null}
          </div>
        </div>
        <StatusPill label={step.status} />
      </div>

      {step.input_preview ? (
        <TraceDetailBlock label="입력" value={step.input_preview} />
      ) : null}

      <TraceDetailBlock label="출력" value={step.output_text || "출력 없음"} tone={step.error_message ? "error" : "default"} />

      {step.error_message ? <TraceDetailBlock label="오류" value={step.error_message} tone="error" /> : null}

      {metadataText ? (
        <details className="mt-2 border border-slate-200 bg-slate-50 px-3 py-2 text-xs" style={{ borderRadius: 8 }}>
          <summary className="cursor-pointer font-semibold text-slate-600">메타데이터</summary>
          <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-slate-600">
            {metadataText}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

function TraceDetailBlock({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "error";
}) {
  return (
    <div className={`mt-2 border px-3 py-2 text-xs ${tone === "error" ? "border-rose-200 bg-rose-50" : "border-slate-200 bg-slate-50"}`} style={{ borderRadius: 8 }}>
      <div className="flex items-center justify-between gap-2">
        <div className={`font-semibold ${tone === "error" ? "text-rose-700" : "text-slate-500"}`}>{label}</div>
        <CopyTextButton text={value} label={`${label} 복사`} />
      </div>
      <pre className={`mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 ${tone === "error" ? "text-rose-700" : "text-slate-700"}`}>
        {value}
      </pre>
    </div>
  );
}

function TraceHeader({ title, status, subtitle }: { title: string; status: string; subtitle?: string }) {
  return (
    <div className="border-b border-slate-200 pb-3">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-950">{title}</div>
          {subtitle ? <div className="mt-1 truncate text-xs text-slate-500">{subtitle}</div> : null}
        </div>
        <StatusPill label={status} />
      </div>
    </div>
  );
}

function LiveTrace({
  events,
  agentDrafts,
  compact = false,
}: {
  events: LiveEvent[];
  agentDrafts: Record<string, string>;
  compact?: boolean;
}) {
  const visibleEvents = events.slice(compact ? -10 : -24);
  const draftEntries = Object.entries(agentDrafts);
  return (
    <section className="space-y-2">
      <SectionTitle icon={<Activity size={14} />} label="Live events" count={events.length} />
      {visibleEvents.length ? (
        <div className="space-y-2">
          {visibleEvents.map((event, index) => (
            <LiveEventRow key={`${event.seq ?? index}-${event.event}-${event.tool_name ?? event.step ?? ""}`} event={event} />
          ))}
        </div>
      ) : (
        <div className="border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-sm text-slate-500" style={{ borderRadius: 8 }}>
          스트림을 기다리는 중
        </div>
      )}
      {draftEntries.length ? (
        <div className="space-y-2 pt-1">
          <SectionTitle icon={<MessageSquare size={14} />} label="Agent drafts" count={draftEntries.length} />
          {draftEntries.map(([key, draft]) => (
            <div key={key} className="border border-slate-200 bg-white p-2 text-xs" style={{ borderRadius: 8 }}>
              <div className="flex min-w-0 items-center justify-between gap-2">
                <div className="truncate font-medium text-slate-700">{key.slice(0, 8)}</div>
                <span className="shrink-0 text-slate-400">{draft.length}자</span>
              </div>
              <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words border border-slate-200 bg-slate-50 p-2 font-mono text-[11px] leading-5 text-slate-600" style={{ borderRadius: 6 }}>
                {draft.trim() || "수신된 초안이 없습니다."}
              </pre>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function LiveEventRow({ event }: { event: LiveEvent }) {
  const Icon = eventIcon(event);
  const tone = eventTone(event);
  return (
    <div className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2">
      <span className={`mt-1 flex h-5 w-5 items-center justify-center border ${tone.dot}`} style={{ borderRadius: 999 }}>
        <Icon size={12} />
      </span>
      <div className={`min-w-0 border px-3 py-2 text-xs ${tone.surface}`} style={{ borderRadius: 8 }}>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="truncate font-medium text-slate-800">{formatLiveEvent(event)}</span>
          {event.seq ? <span className="shrink-0 text-slate-400">#{event.seq}</span> : null}
        </div>
        {event.agent_name ? <div className="mt-1 truncate text-slate-500">{event.agent_name}</div> : null}
        {event.event.startsWith("tool.") ? <ToolEventDetails event={event} /> : null}
        {event.error ? <div className="mt-2 break-words text-rose-700">{event.error}</div> : null}
      </div>
    </div>
  );
}

function ToolEventDetails({ event }: { event: LiveEvent }) {
  return (
    <div className="mt-2 grid gap-1.5">
      {event.input_preview ? (
        <PreviewLine label="입력" value={event.input_preview} truncated={event.input_truncated} />
      ) : null}
      {event.output_preview ? (
        <PreviewLine label="결과" value={event.output_preview} truncated={event.output_truncated} />
      ) : null}
    </div>
  );
}

function PreviewLine({ label, value, truncated }: { label: string; value: string; truncated?: boolean }) {
  return (
    <div className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 border border-slate-200 bg-white px-2 py-1.5 text-slate-500" style={{ borderRadius: 6 }}>
      <span className="font-medium text-slate-400">{label}</span>
      <span className="min-w-0 break-words font-mono text-[11px] leading-5 text-slate-600">
        {value}{truncated ? " ..." : ""}
      </span>
    </div>
  );
}

function SectionTitle({ icon, label, count }: { icon: ReactNode; label: string; count: number }) {
  return (
    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500">
      <span className="inline-flex min-w-0 items-center gap-1.5">
        {icon}
        <span>{label}</span>
      </span>
      <span className="text-slate-400">{count}</span>
    </div>
  );
}

function StatusPill({ label }: { label: string }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center border border-slate-200 bg-white px-2 text-xs font-medium text-slate-500" style={{ borderRadius: 999 }}>
      {label}
    </span>
  );
}

function formatLiveEvent(event: LiveEvent) {
  if (event.event === "run.started") return "실행 시작";
  if (event.event === "run.completed") return "실행 완료";
  if (event.event === "token.delta") return "최종 답변 수신";
  if (event.event === "agent.token.delta") return `${event.agent_name ?? "에이전트"} 초안 수신`;
  if (event.event === "planner.task.created") return `${event.agent_name ?? "에이전트"} 작업 배정`;
  if (event.event === "llm.started") return `${event.agent_name ?? "모델"} 호출`;
  if (event.event === "llm.completed") return `${event.agent_name ?? "모델"} 응답 완료`;
  if (event.event === "guardrail.checked") return "가드레일 검사";
  if (event.event === "step.started") return `${stepLabel(event.step ?? event.node ?? "단계")} 시작`;
  if (event.event === "step.completed") return `${stepLabel(event.step ?? event.node ?? "단계")} 완료`;
  if (event.event === "tool.started") return `${event.tool_name ?? "툴"} 시작`;
  if (event.event === "tool.completed") {
    const elapsed = typeof event.elapsed_ms === "number" ? ` · ${event.elapsed_ms}ms` : "";
    return `${event.tool_name ?? "툴"} ${event.ok === false ? "실패" : "완료"}${elapsed}`;
  }
  if (event.event === "guardrail.blocked") return "가드레일 차단";
  if (event.event === "run.failed") return "실행 실패";
  return event.event;
}

function eventIcon(event: LiveEvent) {
  if (event.event === "tool.started" || event.event === "tool.completed") return Wrench;
  if (event.event === "run.completed") return CheckCircle2;
  if (event.event === "run.failed" || event.ok === false) return XCircle;
  if (event.event === "guardrail.blocked") return ShieldAlert;
  if (event.event === "planner.task.created" || event.node === "router") return Route;
  if (event.event.includes("llm") || event.event.includes("token")) return MessageSquare;
  if (event.event.endsWith(".started")) return CircleDot;
  return Activity;
}

function eventTone(event: LiveEvent) {
  if (event.event === "run.failed" || event.ok === false) {
    return {
      dot: "border-rose-200 bg-rose-50 text-rose-700",
      surface: "border-rose-200 bg-rose-50/50",
    };
  }
  if (event.event === "run.completed" || event.event.endsWith(".completed")) {
    return {
      dot: "border-emerald-200 bg-emerald-50 text-emerald-700",
      surface: "border-slate-200 bg-white",
    };
  }
  if (event.event === "tool.started" || event.event === "planner.task.created") {
    return {
      dot: "border-amber-200 bg-amber-50 text-amber-700",
      surface: "border-amber-200 bg-amber-50/40",
    };
  }
  return {
    dot: "border-slate-200 bg-white text-slate-500",
    surface: "border-slate-200 bg-white",
  };
}

function stepLabel(stepType: string) {
  const labels: Record<string, string> = {
    input_guardrail: "입력 가드레일",
    load_agents: "에이전트 로드",
    planner: "플래너",
    router: "라우터",
    worker: "작업 에이전트",
    single_worker: "단일 에이전트",
    template_finalizer: "협업 결과 정리",
    decision_finalizer: "투표·심사 결과 확인",
    synthesizer: "응답 통합",
    output_guardrail: "출력 가드레일",
    persist_result: "결과 저장",
    llm_call: "모델 호출",
    tool_execution: "툴 실행",
    single_agent_answer: "최종 답변",
    error: "오류",
  };
  return labels[stepType] ?? stepType;
}

function formatMetadata(value: Record<string, unknown>) {
  if (!value || !Object.keys(value).length) return "";
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
