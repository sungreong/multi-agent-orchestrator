import { CheckCircle2, Clock3, FlaskConical, Maximize2, Play, Trash2, Wand2, X, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { HelpGuideIcon } from "./ContextHelp";
import { AgentTestResultPanel, type AgentTestResult } from "./AgentTestResultPanel";
import type { AgentTestRunLog } from "../hooks/useAgentStudioTestLogs";

const QUICK_TEST_PROMPTS = [
  "이 에이전트의 역할을 한 문장으로 설명해줘.",
  "내 요청을 처리할 때 확인해야 할 핵심 기준 3가지를 알려줘.",
  "연결된 문서나 툴을 참고해서 짧게 답해줘.",
];

type Props = {
  compact?: boolean;
  simple?: boolean;
  toolNames?: string[];
  input: string;
  result: AgentTestResult | null;
  error: string;
  testing: boolean;
  canTest: boolean;
  provider: string;
  modelName: string;
  promptAssetCount: number;
  toolCount: number;
  history: AgentTestRunLog[];
  activeLogId: string | null;
  onInputChange: (value: string) => void;
  onRun: () => void;
  onSelectHistory: (log: AgentTestRunLog) => void;
  onClearHistory: () => void;
};

export function AgentStudioTestPanel({
  compact = false,
  simple = false,
  toolNames = [],
  input,
  result,
  error,
  testing,
  canTest,
  provider,
  modelName,
  promptAssetCount,
  toolCount,
  history,
  activeLogId,
  onInputChange,
  onRun,
  onSelectHistory,
  onClearHistory,
}: Props) {
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const trimmed = input.trim();
  const disabled = !canTest || testing || !trimmed;
  const successCount = history.filter((log) => log.status === "success").length;
  const errorCount = history.length - successCount;

  return (
    <div className={compact || simple ? "grid min-w-0 gap-3" : "grid gap-3 2xl:grid-cols-[minmax(0,1fr)_23rem]"}>
      <div className="grid min-w-0 gap-3">
        <div className="overflow-hidden border border-slate-200 bg-white" style={{ borderRadius: 8 }}>
          <div className="border-b border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="label inline-flex items-center gap-1">
                <FlaskConical size={13} /> 테스트 콘솔
                <HelpGuideIcon guideKey="studio.agent.test" />
              </span>
              <span className="text-xs text-slate-500">
                {canTest
                  ? simple ? `문서 ${promptAssetCount}개 · 도구 ${toolCount}개` : `${provider} · ${modelName} · 문서 ${promptAssetCount} · 툴 ${toolCount}`
                  : "선택한 버전은 테스트할 수 없습니다."}
              </span>
            </div>
          </div>
          <div className="grid gap-2 p-3">
            {simple && toolNames.length > 0 && (
              <p className="break-words rounded-lg bg-amber-50 p-2 text-xs leading-5 text-amber-900">
                질문에 따라 사용할 수 있는 도구 · {toolNames.join(", ")}
              </p>
            )}
            <div>
              <div className="mb-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>질문</span>
                <span>{trimmed.length}자</span>
              </div>
              <textarea
                className="input min-h-28 resize-y leading-6"
                aria-label="테스트 질문"
                value={input}
                onChange={(event) => onInputChange(event.target.value)}
                placeholder="에이전트에게 바로 던질 테스트 질문을 입력하세요."
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {!simple && <div className="flex min-w-0 flex-wrap gap-1.5">
                {QUICK_TEST_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    className="button h-8 max-w-full overflow-hidden px-2 text-xs"
                    type="button"
                    onClick={() => onInputChange(prompt)}
                    title={prompt}
                  >
                    <Wand2 size={13} className="shrink-0" /> <span className="max-w-72 truncate">{prompt}</span>
                  </button>
                ))}
              </div>}
              {simple && <span className="text-xs leading-5 text-slate-600">저장한 초안으로 답변합니다. 질문은 자유롭게 수정하세요.</span>}
              <button className="button button-primary min-h-11 w-full min-w-36 px-4 sm:w-auto" disabled={disabled} onClick={onRun}>
                <Play size={15} /> {testing ? "실행 중" : "테스트 실행"}
              </button>
            </div>
          </div>
        </div>

        {error ? (
          <div className="border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" style={{ borderRadius: 8 }}>
            {error}
          </div>
        ) : null}
        {result ? <AgentTestResultPanel result={result} /> : null}
      </div>

      {(!simple || history.length > 0) && <aside className="grid min-w-0 content-start gap-2 border border-slate-200 bg-slate-50 p-3" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-semibold">실험 로그</div>
            <div className="text-xs text-slate-500">
              {history.length ? `최근 ${history.length}회 · 성공 ${successCount} · 실패 ${errorCount}` : "아직 실행 기록이 없습니다."}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button className="button h-8 px-2 text-xs" disabled={!history.length} onClick={() => setHistoryModalOpen(true)}>
              <Maximize2 size={13} /> 크게 보기
            </button>
            <button className="button h-8 px-2 text-xs" disabled={!history.length} onClick={onClearHistory}>
              <Trash2 size={13} /> 비우기
            </button>
          </div>
        </div>
        <div className="grid max-h-[34rem] gap-2 overflow-auto pr-1">
          {history.map((log) => {
            const toolNames = logToolNames(log);
            return (
              <button
                key={log.id}
                className={`grid gap-1.5 border bg-white p-2 text-left text-xs transition-colors hover:border-slate-400 ${
                  activeLogId === log.id ? "border-slate-900" : "border-slate-200"
                }`}
                style={{ borderRadius: 8 }}
                onClick={() => onSelectHistory(log)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center gap-1 font-medium ${log.status === "success" ? "text-emerald-700" : "text-rose-700"}`}>
                    {log.status === "success" ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                    {log.status === "success" ? "성공" : "실패"}
                  </span>
                  <span className="inline-flex items-center gap-1 text-slate-400">
                    <Clock3 size={12} /> {formatRunTime(log.startedAt)} · {log.durationMs}ms
                  </span>
                </div>
                <div className="line-clamp-2 font-medium text-slate-700">{log.input}</div>
                <div className={`${log.status === "success" ? "text-slate-500" : "text-rose-600"} line-clamp-2`}>
                  {logOutputPreview(log)}
                </div>
                {toolNames ? <div className="line-clamp-1 text-slate-500">사용 툴: {toolNames}</div> : null}
                <div className="flex items-center justify-between gap-2 text-slate-400">
                  <span className="min-w-0 truncate">{log.modelLabel}</span>
                  <span className="shrink-0">문서 {log.promptAssetCount} · {logToolSummary(log)}</span>
                </div>
              </button>
            );
          })}
          {!history.length ? (
            <div className="border border-dashed border-slate-300 bg-white p-3 text-sm text-slate-500" style={{ borderRadius: 8 }}>
              테스트를 실행하면 입력, 응답 요약, 툴 결과, 모델, 실행 시간이 이곳에 쌓입니다.
            </div>
          ) : null}
        </div>
      </aside>}

      {historyModalOpen ? (
        <AgentTestHistoryModal
          history={history}
          activeLogId={activeLogId}
          successCount={successCount}
          errorCount={errorCount}
          onSelectHistory={onSelectHistory}
          onClearHistory={onClearHistory}
          onClose={() => setHistoryModalOpen(false)}
        />
      ) : null}
    </div>
  );
}

export function AgentTestHistoryModal({
  history,
  activeLogId,
  successCount,
  errorCount,
  onSelectHistory,
  onClearHistory,
  onClose,
}: {
  history: AgentTestRunLog[];
  activeLogId: string | null;
  successCount: number;
  errorCount: number;
  onSelectHistory: (log: AgentTestRunLog) => void;
  onClearHistory: () => void;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState(activeLogId ?? history[0]?.id ?? "");
  const selectedLog = useMemo(
    () => history.find((log) => log.id === selectedId) ?? history.find((log) => log.id === activeLogId) ?? history[0],
    [activeLogId, history, selectedId],
  );

  useEffect(() => {
    if (!history.length) return;
    if (!selectedLog) setSelectedId(activeLogId ?? history[0]?.id ?? "");
  }, [activeLogId, history, selectedLog]);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  function selectLog(log: AgentTestRunLog) {
    setSelectedId(log.id);
    onSelectHistory(log);
  }

  function clearAndClose() {
    onClearHistory();
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-3" role="dialog" aria-modal="true" aria-label="테스트 이력 상세">
      <div className="max-h-[90vh] w-[min(1220px,96vw)] overflow-hidden border border-slate-300 bg-white shadow-2xl" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 font-semibold text-slate-950">
              <FlaskConical size={16} /> 테스트 이력 상세
            </div>
            <div className="mt-1 text-xs text-slate-500">
              최근 {history.length}회 · 성공 {successCount} · 실패 {errorCount}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button className="button h-8 px-2 text-xs" type="button" disabled={!history.length} onClick={clearAndClose}>
              <Trash2 size={13} /> 비우기
            </button>
            <button className="button h-8 px-2 text-xs" type="button" onClick={onClose}>
              <X size={13} /> 닫기
            </button>
          </div>
        </div>

        <div className="grid h-[calc(90vh-4.25rem)] min-h-0 grid-rows-[minmax(0,15rem)_minmax(0,1fr)] overflow-hidden lg:grid-cols-[21rem_minmax(0,1fr)] lg:grid-rows-1">
          <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] border-b border-slate-200 bg-slate-50/70 p-3 lg:border-b-0 lg:border-r">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">실행 이력</span>
              <span className="text-xs text-slate-500">{history.length}개</span>
            </div>
            <div className="grid min-h-0 gap-2 overflow-auto pr-1">
              {history.map((log) => (
                <button
                  key={log.id}
                  className={`grid gap-1.5 border bg-white p-2 text-left text-xs transition-colors hover:border-slate-400 ${
                    selectedLog?.id === log.id ? "border-slate-950 ring-1 ring-slate-950" : "border-slate-200"
                  }`}
                  style={{ borderRadius: 8 }}
                  type="button"
                  onClick={() => selectLog(log)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1 font-medium ${log.status === "success" ? "text-emerald-700" : "text-rose-700"}`}>
                      {log.status === "success" ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                      {log.status === "success" ? "성공" : "실패"}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-400">
                      <Clock3 size={12} /> {formatRunTime(log.startedAt)} · {log.durationMs}ms
                    </span>
                  </div>
                  <div className="line-clamp-2 font-medium text-slate-700">{log.input}</div>
                  <div className={`${log.status === "success" ? "text-slate-500" : "text-rose-600"} line-clamp-2`}>
                    {logOutputPreview(log)}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-slate-400">
                    <span className="min-w-0 truncate">{log.modelLabel}</span>
                    <span className="shrink-0">{logToolSummary(log)}</span>
                  </div>
                </button>
              ))}
              {!history.length ? (
                <div className="border border-dashed border-slate-300 bg-white p-3 text-sm text-slate-500" style={{ borderRadius: 8 }}>
                  아직 실행 기록이 없습니다.
                </div>
              ) : null}
            </div>
          </div>

          <div className="min-h-0 min-w-0 overflow-hidden bg-white">
            {selectedLog ? <TestHistoryDetail log={selectedLog} /> : (
              <div className="p-6 text-sm text-slate-500">확인할 테스트 이력이 없습니다.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function TestHistoryDetail({ log }: { log: AgentTestRunLog }) {
  const toolNames = logToolNames(log);
  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <div className="border-b border-slate-200 bg-slate-50 px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className={`inline-flex items-center gap-1.5 font-semibold ${log.status === "success" ? "text-emerald-700" : "text-rose-700"}`}>
            {log.status === "success" ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
            {log.status === "success" ? "성공한 테스트" : "실패한 테스트"}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{formatRunDateTime(log.startedAt)}</span>
            <span>{log.durationMs}ms</span>
            <span>{log.modelLabel}</span>
          </div>
        </div>
      </div>

      <div className="min-h-0 overflow-auto p-3">
        <div className="grid gap-3">
          <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
            <div className="mb-1 text-xs font-semibold text-slate-500">질문</div>
            <div className="whitespace-pre-wrap text-sm leading-6 text-slate-900">{log.input}</div>
          </section>

          <div className="grid gap-2 text-xs text-slate-600 sm:grid-cols-3">
            <HistoryMeta label="자료" value={`문서 ${log.promptAssetCount} · 툴 ${log.toolCount}`} />
            <HistoryMeta label="툴 실행" value={logToolSummary(log)} />
            <HistoryMeta label="사용 툴" value={toolNames || "없음"} />
          </div>

          {log.status === "error" ? (
            <section className="border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" style={{ borderRadius: 8 }}>
              <div className="font-semibold">실패 원인</div>
              <div className="mt-1 whitespace-pre-wrap leading-6">{log.error || "실패 원인을 확인할 수 없습니다."}</div>
            </section>
          ) : log.result ? (
            <AgentTestResultPanel result={log.result} />
          ) : (
            <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
              <div className="mb-1 text-xs font-semibold text-slate-500">최종 응답</div>
              <div className="whitespace-pre-wrap text-sm leading-6 text-slate-900">{log.output || "응답 없음"}</div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function HistoryMeta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border border-slate-200 bg-slate-50 px-3 py-2" style={{ borderRadius: 8 }}>
      <div className="text-[11px] font-semibold text-slate-400">{label}</div>
      <div className="mt-1 truncate font-medium text-slate-800">{value}</div>
    </div>
  );
}

function formatRunTime(value: string) {
  return new Date(value).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
}

function formatRunDateTime(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function logOutputPreview(log: AgentTestRunLog) {
  if (log.status === "error") return log.error || "실패 원인을 확인할 수 없습니다.";
  return log.output || "응답 없음";
}

function logToolSummary(log: AgentTestRunLog) {
  const tools = log.result?.tool_results ?? [];
  if (!tools.length) return `툴 ${log.toolCount}`;
  const success = tools.filter((tool) => tool.ok).length;
  return `툴 ${success}/${tools.length}`;
}

function logToolNames(log: AgentTestRunLog) {
  const tools = log.result?.tool_results ?? [];
  if (!tools.length) return "";
  const names = tools.slice(0, 2).map((tool) => tool.tool_name).join(", ");
  return tools.length > 2 ? `${names} 외 ${tools.length - 2}` : names;
}
