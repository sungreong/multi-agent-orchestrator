import { AlertCircle, Bot, Clock3, ListTree, RefreshCw, Wrench, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useEffect, useMemo } from "react";
import { getRunTrace } from "../api/endpoints";
import type { AgentRunStep, RunTrace } from "../types/domain";
import { CopyTextButton } from "./CopyTextButton";
import { RunTracePanel } from "./RunTracePanel";

type Props = {
  runId: string | null;
  onClose: () => void;
};

export function RunTraceModal({ runId, onClose }: Props) {
  const traceQuery = useQuery({
    queryKey: ["run-trace", runId],
    queryFn: () => getRunTrace(runId!),
    enabled: Boolean(runId),
  });

  useEffect(() => {
    if (!runId) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose, runId]);

  if (!runId) return null;

  const trace = traceQuery.data ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-3"
      role="dialog"
      aria-modal="true"
      aria-label="에이전트 호출 상세"
    >
      <div className="max-h-[90vh] w-[min(1280px,96vw)] overflow-hidden border border-slate-300 bg-white shadow-2xl" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 font-semibold text-slate-950">
              <ListTree size={16} /> 에이전트 호출 상세
            </div>
            <div className="mt-1 truncate text-xs text-slate-500">run {runId}</div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {traceQuery.isError ? (
              <button className="button h-8 px-2 text-xs" type="button" onClick={() => void traceQuery.refetch()}>
                <RefreshCw size={13} /> 다시 시도
              </button>
            ) : null}
            <button className="button h-8 px-2 text-xs" type="button" onClick={onClose}>
              <X size={13} /> 닫기
            </button>
          </div>
        </div>

        <div className="h-[calc(90vh-4.25rem)] min-h-0 overflow-hidden">
          {traceQuery.isLoading ? (
            <TraceModalState icon={<Clock3 size={18} />} title="호출 기록을 불러오는 중" />
          ) : traceQuery.isError ? (
            <TraceModalState
              icon={<AlertCircle size={18} />}
              title="호출 기록을 불러오지 못했습니다"
              description={traceErrorMessage(traceQuery.error)}
            />
          ) : trace ? (
            <RunTraceModalContent trace={trace} />
          ) : (
            <TraceModalState icon={<AlertCircle size={18} />} title="확인할 호출 기록이 없습니다" />
          )}
        </div>
      </div>
    </div>
  );
}

export function RunTraceModalContent({ trace }: { trace: RunTrace }) {
  const agentCalls = useMemo(() => buildAgentCalls(trace), [trace]);
  const plannerStep = trace.steps.find((step) => step.step_type === "central_planner");

  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)] overflow-hidden lg:grid-cols-[minmax(0,1.25fr)_minmax(20rem,0.75fr)]">
      <div className="min-h-0 overflow-y-auto border-b border-slate-200 bg-white p-4 lg:border-b-0 lg:border-r">
        <div className="mb-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-950">사용자 질문</div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{trace.run.input_message}</p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs text-slate-500 md:justify-end">
            <StatusPill label={trace.run.status} />
            <StatusPill label={trace.run.execution_mode} />
          </div>
        </div>

        {plannerStep ? (
          <section className="mb-4 border border-slate-200 bg-slate-50 p-3" style={{ borderRadius: 8 }}>
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-500">플랜</div>
              <div className="flex shrink-0 items-center gap-2">
                <CopyTextButton text={plannerStep.output_text} label="플랜 복사" />
                <StatusPill label={stringFromMeta(plannerStep.metadata_json, "execution_strategy") || "strategy"} />
              </div>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{plannerStep.output_text}</p>
          </section>
        ) : null}

        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Bot size={14} /> 호출된 에이전트
            </span>
            <span>{agentCalls.length}개</span>
          </div>
          {agentCalls.length ? (
            agentCalls.map((call) => <AgentCallCard key={call.key} call={call} />)
          ) : (
            <div className="border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-500" style={{ borderRadius: 8 }}>
              기록된 에이전트 호출이 없습니다.
            </div>
          )}
        </section>
      </div>

      <div className="min-h-0 overflow-y-auto bg-[#fafaf8] p-4">
        <RunTracePanel trace={trace} />
      </div>
    </div>
  );
}

type AgentCall = {
  key: string;
  name: string;
  versionLabel: string;
  orderLabel: string;
  status: string;
  engine: string;
  task: string;
  result: string;
  insufficientEvidence: boolean;
  fallbackReason: string;
  tools: AgentRunStep[];
};

function AgentCallCard({ call }: { call: AgentCall }) {
  return (
    <article className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <strong className="min-w-0 break-words text-sm text-slate-950">{call.name}</strong>
            <StatusPill label={call.versionLabel} />
          </div>
          <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-500">
            <span>{call.orderLabel}</span>
            <span>{call.engine}</span>
            {call.insufficientEvidence ? <span className="text-amber-700">근거 부족</span> : null}
          </div>
        </div>
        <StatusPill label={call.status} />
      </div>

      {call.task ? (
        <div className="mt-3 border border-slate-200 bg-slate-50 px-3 py-2" style={{ borderRadius: 8 }}>
          <div className="text-xs font-semibold text-slate-500">배정된 작업</div>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{call.task}</p>
        </div>
      ) : null}

      <div className="mt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-500">에이전트 결과</div>
          <CopyTextButton text={call.result} label={`${call.name} 에이전트 결과 복사`} />
        </div>
        <p className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words border border-slate-200 bg-white px-3 py-2 text-sm leading-6 text-slate-800" style={{ borderRadius: 8 }}>
          {call.result || "결과 텍스트가 없습니다."}
        </p>
      </div>

      {call.fallbackReason ? (
        <div className="mt-3 break-words text-xs text-amber-700">fallback: {call.fallbackReason}</div>
      ) : null}

      {call.tools.length ? (
        <div className="mt-3 space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
            <Wrench size={13} /> 툴 호출 {call.tools.length}개
          </div>
          {call.tools.map((tool) => (
            <ToolCallRow key={tool.id} step={tool} />
          ))}
        </div>
      ) : null}
    </article>
  );
}

function ToolCallRow({ step }: { step: AgentRunStep }) {
  const toolName = stringFromMeta(step.metadata_json, "tool_name") || "툴";
  const toolType = stringFromMeta(step.metadata_json, "tool_type");
  const ok = booleanFromMeta(step.metadata_json, "ok");
  const inputText = jsonTextFromMeta(step.metadata_json, "input");
  return (
    <div className="border border-slate-200 bg-slate-50 px-3 py-2 text-xs" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 break-words font-medium text-slate-800">{toolName}</span>
        <span className={ok ? "text-emerald-700" : "text-rose-700"}>{ok ? "성공" : "실패"}</span>
      </div>
      {toolType ? <div className="mt-1 text-slate-500">{toolType}</div> : null}
      {inputText ? (
        <div className="mt-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-500">입력</span>
            <CopyTextButton text={inputText} label={`${toolName} 툴 입력 복사`} />
          </div>
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words border border-slate-200 bg-white p-2 font-mono text-[11px] leading-5 text-slate-600" style={{ borderRadius: 6 }}>
            {inputText}
          </pre>
        </div>
      ) : null}
      {step.output_text ? (
        <div className="mt-2">
          <div className="mb-1 flex justify-end">
            <CopyTextButton text={step.output_text} label={`${toolName} 툴 결과 복사`} />
          </div>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words border border-slate-200 bg-white p-2 font-mono text-[11px] leading-5 text-slate-600" style={{ borderRadius: 6 }}>
            {step.output_text}
          </pre>
        </div>
      ) : null}
    </div>
  );
}

function TraceModalState({ icon, title, description }: { icon: ReactNode; title: string; description?: string }) {
  return (
    <div className="flex h-full items-center justify-center p-6 text-center">
      <div className="max-w-md">
        <div className="mx-auto flex h-10 w-10 items-center justify-center border border-slate-200 bg-white text-slate-600 shadow-sm" style={{ borderRadius: 8 }}>
          {icon}
        </div>
        <div className="mt-3 font-semibold text-slate-950">{title}</div>
        {description ? <p className="mt-2 break-words text-sm leading-6 text-slate-500">{description}</p> : null}
      </div>
    </div>
  );
}

function buildAgentCalls(trace: RunTrace): AgentCall[] {
  const workerSteps = trace.steps.filter((step) => step.step_type === "worker");
  const llmSteps = trace.steps.filter((step) => step.step_type === "llm_call");
  const toolSteps = trace.steps.filter((step) => step.step_type === "tool_execution");
  const calls = trace.agents.map((agent) => {
    const workerStep = lastStepForAgent(workerSteps, agent.agent_version_id);
    const llmStep = lastStepForAgent(llmSteps, agent.agent_version_id);
    const metadata = { ...(llmStep?.metadata_json ?? {}), ...(workerStep?.metadata_json ?? {}) };
    const snapshot = agent.snapshot_json;
    const name = stringFromMeta(snapshot, "agent_name") || stringFromMeta(metadata, "agent_name") || agent.agent_version_id.slice(0, 8);
    const versionNumber = numberFromMeta(snapshot, "agent_version_number");
    return {
      key: agent.id,
      name,
      versionLabel: versionNumber ? `v${versionNumber}` : agent.agent_version_id.slice(0, 8),
      orderLabel: `실행 #${agent.execution_order + 1}`,
      status: agent.status,
      engine: stringFromMeta(metadata, "execution_engine") || "legacy",
      task: stringFromMeta(metadata, "central_task"),
      result: workerStep?.output_text ?? "",
      insufficientEvidence: booleanFromMeta(metadata, "insufficient_evidence"),
      fallbackReason: stringFromMeta(metadata, "agent_loop_fallback_reason"),
      tools: toolSteps.filter((step) => step.agent_version_id === agent.agent_version_id),
    };
  });

  const knownVersionIds = new Set(trace.agents.map((agent) => agent.agent_version_id));
  for (const step of workerSteps) {
    if (!step.agent_version_id || knownVersionIds.has(step.agent_version_id)) continue;
    calls.push({
      key: step.id,
      name: stringFromMeta(step.metadata_json, "agent_name") || step.agent_version_id.slice(0, 8),
      versionLabel: step.agent_version_id.slice(0, 8),
      orderLabel: "실행 기록",
      status: step.status,
      engine: stringFromMeta(step.metadata_json, "execution_engine") || "legacy",
      task: stringFromMeta(step.metadata_json, "central_task"),
      result: step.output_text,
      insufficientEvidence: booleanFromMeta(step.metadata_json, "insufficient_evidence"),
      fallbackReason: stringFromMeta(step.metadata_json, "agent_loop_fallback_reason"),
      tools: toolSteps.filter((tool) => tool.agent_version_id === step.agent_version_id),
    });
  }
  return calls;
}

function lastStepForAgent(steps: AgentRunStep[], agentVersionId: string) {
  return [...steps].reverse().find((step) => step.agent_version_id === agentVersionId);
}

function StatusPill({ label }: { label: string }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center border border-slate-200 bg-white px-2 text-xs font-medium text-slate-500" style={{ borderRadius: 999 }}>
      {label}
    </span>
  );
}

function stringFromMeta(value: Record<string, unknown>, key: string) {
  const item = value[key];
  return typeof item === "string" ? item : "";
}

function booleanFromMeta(value: Record<string, unknown>, key: string) {
  return value[key] === true;
}

function numberFromMeta(value: Record<string, unknown>, key: string) {
  const item = value[key];
  return typeof item === "number" ? item : 0;
}

function jsonTextFromMeta(value: Record<string, unknown>, key: string) {
  const item = value[key];
  if (item == null || item === "") {
    return "";
  }
  if (typeof item === "string") {
    return item;
  }
  try {
    return JSON.stringify(item, null, 2);
  } catch {
    return String(item);
  }
}

function traceErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "잠시 후 다시 시도하세요.";
}
