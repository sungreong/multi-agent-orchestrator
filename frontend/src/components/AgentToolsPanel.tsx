import { History, ArrowRightLeft, CheckCircle2, FlaskConical, Play, Save, Wrench, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { type AgentTestResult } from "./AgentTestResultPanel";
import { ToolMultiSelect } from "./ToolMultiSelect";
import type { ToolSummary } from "../types/domain";

type RunTarget = "saved" | "current" | "both";

type Props = {
  tools: ToolSummary[];
  savedTools: ToolSummary[];
  selectedToolIds: string[];
  requiredToolIds: string[];
  canManage: boolean;
  canTest: boolean;
  onChange: (toolIds: string[]) => void;
  onSave: () => Promise<void>;
  onRunTest: (input: string, toolIds: string[]) => Promise<AgentTestResult>;
};

export function AgentToolsPanel({
  tools,
  savedTools,
  selectedToolIds,
  requiredToolIds,
  canManage,
  canTest,
  onChange,
  onSave,
  onRunTest,
}: Props) {
  const [input, setInput] = useState("연결된 툴을 기준으로 이 요청을 검토해줘.");
  const [savedResult, setSavedResult] = useState<AgentTestResult | null>(null);
  const [currentResult, setCurrentResult] = useState<AgentTestResult | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState<RunTarget | null>(null);
  const [saving, setSaving] = useState(false);

  const savedToolIds = useMemo(() => savedTools.map((tool) => tool.id), [savedTools]);
  const savedKey = savedToolIds.join(",");
  const selectedKey = selectedToolIds.join(",");
  const currentTools = resolveTools(selectedToolIds, tools, savedTools);
  const addedTools = currentTools.filter((tool) => !savedToolIds.includes(tool.id));
  const removedTools = savedTools.filter((tool) => !selectedToolIds.includes(tool.id));
  const hasSelectionDelta = addedTools.length > 0 || removedTools.length > 0;
  const canRun = canTest && Boolean(input.trim()) && !running;
  const sameOutput =
    savedResult &&
    currentResult &&
    savedResult.output.trim() &&
    savedResult.output.trim() === currentResult.output.trim();
  const savedRunCount = savedResult?.tool_results?.length ?? savedResult?.tool_count ?? 0;
  const currentRunCount = currentResult?.tool_results?.length ?? currentResult?.tool_count ?? 0;
  const runCountChanged = Boolean(savedResult && currentResult && savedRunCount !== currentRunCount);
  const comparisonLabel =
    savedResult && currentResult
      ? sameOutput
        ? runCountChanged
          ? "응답 동일 · 툴 실행 변화"
          : "응답 변화 없음"
        : "응답 변화 있음"
      : "비교 실행 전";

  useEffect(() => {
    setSavedResult(null);
  }, [savedKey]);

  useEffect(() => {
    setCurrentResult(null);
  }, [selectedKey]);

  async function handleSave() {
    if (!canManage || saving) return;
    setSaving(true);
    try {
      await onSave();
    } finally {
      setSaving(false);
    }
  }

  async function run(target: Exclude<RunTarget, "both">) {
    const toolIds = target === "saved" ? savedToolIds : selectedToolIds;
    if (!canRun) return;
    setRunning(target);
    setError("");
    try {
      const result = await onRunTest(input.trim(), toolIds);
      if (target === "saved") setSavedResult(result);
      if (target === "current") setCurrentResult(result);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "툴 구성 테스트에 실패했습니다.");
    } finally {
      setRunning(null);
    }
  }

  async function runBoth() {
    if (!canRun) return;
    setRunning("both");
    setError("");
    try {
      const [saved, current] = await Promise.all([
        onRunTest(input.trim(), savedToolIds),
        onRunTest(input.trim(), selectedToolIds),
      ]);
      setSavedResult(saved);
      setCurrentResult(current);
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "툴 구성 비교에 실패했습니다.");
    } finally {
      setRunning(null);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="font-semibold">에이전트 툴</div>
            <StatusPill label={`저장 ${savedTools.length}`} />
            <StatusPill label={`선택 ${currentTools.length}`} tone={hasSelectionDelta ? "amber" : "slate"} />
            {requiredToolIds.length ? <StatusPill label={`필수 ${requiredToolIds.length}`} tone="blue" /> : null}
          </div>
          <div className="mt-1 text-xs text-slate-500">연결 구성과 테스트 결과를 한 화면에서 비교합니다.</div>
        </div>
        <button className="button button-primary h-9" disabled={!canManage || saving} onClick={handleSave}>
          <Save size={15} /> {saving ? "저장 중" : "툴 연결 저장"}
        </button>
      </div>

      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_26rem]">
        <ToolMultiSelect
          label="툴 선택"
          tools={tools}
          selectedToolIds={selectedToolIds}
          requiredToolIds={requiredToolIds}
          defaultPageSize={8}
          disabled={!canManage}
          onChange={onChange}
        />

        <aside className="grid content-start gap-3">
          <section className="border border-slate-200 bg-slate-50 p-3" style={{ borderRadius: 8 }}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-sm font-semibold">
                <ArrowRightLeft size={14} /> 선택 변화
              </span>
              <span className="text-xs text-slate-500">{hasSelectionDelta ? "변경 있음" : "저장됨"}</span>
            </div>
            <ToolDelta label="추가" tools={addedTools} empty="추가된 툴 없음" />
            <ToolDelta label="해제" tools={removedTools} empty="해제된 툴 없음" />
          </section>

          <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1 text-sm font-semibold">
                  <FlaskConical size={14} /> 툴 구성 테스트
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {comparisonLabel}
                </div>
              </div>
              <button className="button button-primary h-8 px-2 text-xs" disabled={!canRun} onClick={runBoth}>
                <Play size={13} /> {running === "both" ? "실행 중" : "비교 실행"}
              </button>
            </div>
            {currentTools.some(tool => tool.tool_type === "grep") && <div className="mt-3 rounded-lg bg-slate-50 p-3">
              <strong className="flex items-center gap-2 text-sm"><History size={16}/> 문서 버전·이력</strong>
              <p className="my-2 text-xs leading-5 text-slate-600">질문을 선택한 뒤 현재 선택으로 테스트하세요. 일반 채팅에서는 배포된 버전만 조회합니다.</p>
              <div className="flex flex-wrap gap-2">
                {[
                  ["버전 목록", "이 문서의 버전 이력을 보여줘"],
                  ["변경 비교", "이전 버전과 현재 문서의 차이를 비교해줘"],
                  ["과거 원문", "문서 v1 원문을 보여줘"],
                  ["변경 사유", "변경 이력에서 ‘정책’이 포함된 사유를 찾아줘"],
                  ["날짜별 조회", "지난달 말에 배포되어 있던 문서를 보여줘"],
                ].map(([title, question]) => <button key={title} type="button" className="button !px-2 !text-xs"
                  disabled={!!running} title={question} onClick={() => { setInput(question); setError(""); }}>{title}</button>)}
              </div>
            </div>}
            <textarea
              className="input mt-3 min-h-24 resize-y text-sm leading-6"
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                setError("");
              }}
              placeholder="툴 구성 차이를 볼 테스트 질문"
            />
            <div className="mt-2 grid gap-2 sm:grid-cols-2 2xl:grid-cols-1">
              <button className="button h-9" disabled={!canRun} onClick={() => run("saved")}>
                <Play size={14} /> 저장된 구성
              </button>
              <button className="button h-9" disabled={!canRun} onClick={() => run("current")}>
                <Play size={14} /> 현재 선택
              </button>
            </div>
            {error ? (
              <div className="mt-3 border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700" style={{ borderRadius: 6 }}>
                {error}
              </div>
            ) : null}
          </section>
        </aside>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <ToolRunResultCard title="저장된 구성" tools={savedTools} result={savedResult} running={running === "saved" || running === "both"} />
        <ToolRunResultCard title="현재 선택" tools={currentTools} result={currentResult} running={running === "current" || running === "both"} />
      </div>
    </div>
  );
}

function resolveTools(toolIds: string[], tools: ToolSummary[], fallbackTools: ToolSummary[]) {
  return toolIds
    .map((toolId) => tools.find((tool) => tool.id === toolId) ?? fallbackTools.find((tool) => tool.id === toolId))
    .filter((tool): tool is ToolSummary => Boolean(tool));
}

function StatusPill({ label, tone = "slate" }: { label: string; tone?: "slate" | "amber" | "blue" }) {
  const className =
    tone === "amber"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : tone === "blue"
        ? "border-sky-200 bg-sky-50 text-sky-800"
        : "border-slate-200 bg-slate-50 text-slate-600";
  return (
    <span className={`inline-flex h-6 items-center border px-2 text-xs font-medium ${className}`} style={{ borderRadius: 999 }}>
      {label}
    </span>
  );
}

function ToolDelta({ label, tools, empty }: { label: string; tools: ToolSummary[]; empty: string }) {
  return (
    <div className="mt-2">
      <div className="mb-1 text-xs font-semibold text-slate-500">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {tools.length ? (
          tools.map((tool) => (
            <span key={tool.id} className="inline-flex max-w-full items-center gap-1 border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700" style={{ borderRadius: 999 }}>
              <Wrench size={12} /> <span className="truncate">{tool.name}</span>
            </span>
          ))
        ) : (
          <span className="text-xs text-slate-400">{empty}</span>
        )}
      </div>
    </div>
  );
}

function ToolRunResultCard({
  title,
  tools,
  result,
  running,
}: {
  title: string;
  tools: ToolSummary[];
  result: AgentTestResult | null;
  running: boolean;
}) {
  const toolResults = result?.tool_results ?? [];
  const okCount = toolResults.filter((tool) => tool.ok).length;
  return (
    <section className="min-w-0 border border-slate-200 bg-white" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <div className="min-w-0">
          <div className="font-semibold">{title}</div>
          <div className="mt-1 text-xs text-slate-500">툴 {tools.length}개{result ? ` · 실행 ${okCount}/${toolResults.length}` : ""}</div>
        </div>
        {running ? <span className="text-xs text-slate-500">실행 중</span> : null}
      </div>
      <div className="grid gap-3 p-3">
        <div className="flex min-h-8 flex-wrap gap-1.5">
          {tools.length ? (
            tools.map((tool) => (
              <span key={tool.id} className="inline-flex max-w-full items-center gap-1 border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600" style={{ borderRadius: 999 }}>
                <Wrench size={12} /> <span className="truncate">{tool.name}</span>
              </span>
            ))
          ) : (
            <span className="text-xs text-slate-400">연결된 툴 없음</span>
          )}
        </div>
        {result ? (
          <>
            <div className="max-h-48 overflow-auto whitespace-pre-wrap border border-slate-200 bg-slate-50 p-3 text-sm leading-6 text-slate-800" style={{ borderRadius: 6 }}>
              {result.output || "응답 없음"}
            </div>
            {toolResults.length ? (
              <details className="border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs" style={{ borderRadius: 6 }}>
                <summary className="cursor-pointer font-semibold text-slate-700">
                  툴 실행 흐름 · 성공 {okCount}/{toolResults.length}
                </summary>
                <div className="mt-2 grid gap-1.5">
                  {toolResults.map((tool, index) => (
                    <div key={`${tool.tool_name}-${index}`} className="grid gap-1 border border-slate-200 bg-white px-2 py-1.5" style={{ borderRadius: 6 }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-medium">{tool.tool_name}</span>
                        <span className={`inline-flex shrink-0 items-center gap-1 ${tool.ok ? "text-emerald-700" : "text-rose-700"}`}>
                          {tool.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                          {tool.ok ? "성공" : "실패"} · {tool.elapsed_ms ?? 0}ms
                        </span>
                      </div>
                      <div className="line-clamp-2 text-slate-500">{tool.ok ? resultText(tool) : tool.error || "오류"}</div>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </>
        ) : (
          <div className="border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500" style={{ borderRadius: 6 }}>
            아직 테스트 결과가 없습니다.
          </div>
        )}
      </div>
    </section>
  );
}

function resultText(tool: NonNullable<AgentTestResult["tool_results"]>[number]) {
  if (typeof tool.result === "string") return tool.result;
  if (tool.result != null) return JSON.stringify(tool.result);
  return tool.output_text || "결과 없음";
}
