import { Play, Plus, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api/client";
import { useAuthStore } from "../stores/authStore";
import type { Agent } from "../types/domain";
import type { AgentTestResult } from "./AgentTestResultPanel";
import {
  MAX_REGRESSION_CASES,
  REGRESSION_CONCURRENCY,
  classifyVerdict,
  emptySuite,
  errorOutcome,
  evaluateCase,
  newCase,
  readSuite,
  runPool,
  splitList,
  suiteStorageKey,
  verdictLabels,
  writeSuite,
  type RegressionCase,
  type RegressionOutcome,
  type RegressionSuite,
} from "./agentRegressionLogic";

type Side = "draft" | "published";
type Job = { testCase: RegressionCase; side: Side; versionId: string };

const verdictStyle: Record<string, string> = {
  regression: "border-red-200 bg-red-50 text-red-700",
  improved: "border-emerald-200 bg-emerald-50 text-emerald-700",
  same_pass: "border-slate-200 bg-slate-50 text-slate-600",
  same_fail: "border-amber-200 bg-amber-50 text-amber-800",
  incomplete: "border-slate-200 bg-white text-slate-400",
};

export function AgentRegressionSuite({ agent, canTest }: { agent: Agent; canTest: boolean }) {
  const userId = useAuthStore((state) => state.user?.id);
  const storageKey = suiteStorageKey(userId, agent.id);
  const [suite, setSuite] = useState<RegressionSuite>(emptySuite);
  const [loadedKey, setLoadedKey] = useState("");
  const [results, setResults] = useState<Record<string, RegressionOutcome>>({});
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const draftVersion = agent.versions.find((version) => version.lifecycle_status === "draft");
  const publishedVersionId = agent.current_published_version_id ?? undefined;
  const publishedVersion = agent.versions.find((version) => version.id === publishedVersionId);
  const canRun = canTest && Boolean(draftVersion && publishedVersion) && suite.cases.some((item) => item.input.trim());

  useEffect(() => {
    controller.current?.abort();
    setSuite(readSuite(storageKey));
    setLoadedKey(storageKey);
    setResults({});
    setRunning(false);
  }, [storageKey]);

  useEffect(() => () => controller.current?.abort(), []);

  function updateSuite(next: RegressionSuite) {
    setSuite(next);
    if (loadedKey === storageKey) writeSuite(storageKey, next);
  }

  function updateCase(id: string, patch: Partial<RegressionCase>) {
    updateSuite({ ...suite, cases: suite.cases.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
  }

  async function runSuite() {
    if (!canRun || running || !draftVersion || !publishedVersion) return;
    const abort = new AbortController();
    controller.current = abort;
    setResults({});
    setRunning(true);
    const jobs: Job[] = suite.cases
      .filter((item) => item.input.trim())
      .flatMap((testCase) => [
        { testCase, side: "draft" as const, versionId: draftVersion.id },
        { testCase, side: "published" as const, versionId: publishedVersion.id },
      ]);
    try {
      await runPool(jobs, REGRESSION_CONCURRENCY, async (job) => {
        const started = Date.now();
        let outcome: RegressionOutcome;
        try {
          // tool_ids를 빈 배열로 보내 부작용이 있는 도구가 자동 실행되지 않게 한다.
          const result = await apiFetch<AgentTestResult>(`/api/agents/${agent.id}/test-run`, {
            method: "POST",
            signal: abort.signal,
            body: JSON.stringify({
              input_message: job.testCase.input.trim(),
              version_id: job.versionId,
              tool_ids: suite.allowTools ? undefined : [],
            }),
          });
          outcome = evaluateCase(job.testCase, result, suite.allowTools, Date.now() - started);
        } catch (error) {
          if (abort.signal.aborted) return;
          outcome = errorOutcome(error instanceof Error ? error.message : "테스트 실행에 실패했습니다.", Date.now() - started);
        }
        if (abort.signal.aborted) return;
        setResults((current) => ({ ...current, [`${job.testCase.id}:${job.side}`]: outcome }));
      }, abort.signal);
    } finally {
      if (controller.current === abort) {
        controller.current = null;
        setRunning(false);
      }
    }
  }

  function stopSuite() {
    controller.current?.abort();
    controller.current = null;
    setRunning(false);
  }

  const verdicts = suite.cases.map((item) =>
    classifyVerdict(results[`${item.id}:draft`], results[`${item.id}:published`]),
  );
  const regressionCount = verdicts.filter((item) => item === "regression").length;
  const doneCount = Object.keys(results).length;

  return (
    <section className="grid gap-3 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }} aria-label="회귀 테스트">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-slate-950">회귀 테스트 세트</div>
          <div className="mt-1 text-xs text-slate-500">
            초안과 현재 배포 버전에 같은 질문을 실행해 결과를 비교합니다. 이 브라우저에 사용자·에이전트별로 저장됩니다.
          </div>
        </div>
        <div className="flex gap-2">
          {running ? (
            <button className="button h-9" type="button" onClick={stopSuite}>
              <Square size={14} /> 중지
            </button>
          ) : (
            <button
              className="button button-primary h-9"
              type="button"
              disabled={!canRun}
              title={
                !draftVersion || !publishedVersion
                  ? "초안과 배포 버전이 모두 있어야 비교할 수 있습니다."
                  : "명시적으로 실행할 때만 모델을 호출합니다."
              }
              onClick={runSuite}
            >
              <Play size={14} /> 비교 실행
            </button>
          )}
        </div>
      </div>

      <label className="flex items-start gap-2 text-xs text-slate-700">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={suite.allowTools}
          disabled={running}
          onChange={(event) => updateSuite({ ...suite, allowTools: event.target.checked })}
        />
        <span>
          도구 실행 허용 (도구·출처 검사 사용). 끄면 도구를 호출하지 않으며 도구/출처 검사는 건너뜁니다.
          켜면 버전에 연결된 도구가 실제로 실행되어 부작용이 있을 수 있습니다.
        </span>
      </label>

      {!draftVersion || !publishedVersion ? (
        <div className="border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500" style={{ borderRadius: 6 }}>
          초안 버전과 배포된 버전이 모두 있어야 비교 실행을 할 수 있습니다.
        </div>
      ) : null}

      <div className="grid gap-3">
        {suite.cases.map((item, index) => {
          const draft = results[`${item.id}:draft`];
          const published = results[`${item.id}:published`];
          const verdict = verdicts[index];
          return (
            <div key={item.id} className="grid gap-2 border border-slate-200 bg-slate-50/60 p-3" style={{ borderRadius: 8 }}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">질문 {index + 1}</span>
                <div className="flex items-center gap-2">
                  {draft || published ? (
                    <span className={`border px-2 py-0.5 text-xs ${verdictStyle[verdict]}`} style={{ borderRadius: 999 }}>
                      {verdictLabels[verdict]}
                    </span>
                  ) : null}
                  <button
                    className="button h-8 px-2 text-xs"
                    type="button"
                    disabled={running}
                    aria-label={`질문 ${index + 1} 삭제`}
                    onClick={() => updateSuite({ ...suite, cases: suite.cases.filter((row) => row.id !== item.id) })}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
              <textarea
                className="input min-h-14 resize-y bg-white"
                placeholder="테스트 질문"
                value={item.input}
                disabled={running}
                onChange={(event) => updateCase(item.id, { input: event.target.value })}
              />
              <div className={`grid gap-2 ${suite.allowTools ? "md:grid-cols-3" : ""}`}>
                <ListField
                  label="기대 문구 (쉼표/줄바꿈)"
                  values={item.expectedPhrases}
                  disabled={running}
                  onChange={(values) => updateCase(item.id, { expectedPhrases: values })}
                />
                {suite.allowTools ? (
                  <>
                    <ListField
                      label="기대 도구 이름"
                      values={item.expectedTools}
                      disabled={running}
                      onChange={(values) => updateCase(item.id, { expectedTools: values })}
                    />
                    <ListField
                      label="기대 출처 문구"
                      values={item.expectedCitations}
                      disabled={running}
                      onChange={(values) => updateCase(item.id, { expectedCitations: values })}
                    />
                  </>
                ) : null}
              </div>
              {draft || published ? (
                <div className="grid gap-2 md:grid-cols-2">
                  <OutcomePane title="초안" outcome={draft} />
                  <OutcomePane title="배포" outcome={published} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          className="button h-9"
          type="button"
          disabled={running || suite.cases.length >= MAX_REGRESSION_CASES}
          onClick={() => updateSuite({ ...suite, cases: [...suite.cases, newCase()] })}
        >
          <Plus size={14} /> 질문 추가
        </button>
        {doneCount ? (
          <span className="text-xs text-slate-600" role="status">
            {running ? "실행 중… " : ""}완료 {doneCount}건 · 회귀 {regressionCount}건
          </span>
        ) : null}
      </div>
    </section>
  );
}

function ListField({
  label,
  values,
  disabled,
  onChange,
}: {
  label: string;
  values: string[];
  disabled: boolean;
  onChange: (values: string[]) => void;
}) {
  const [text, setText] = useState(values.join("\n"));
  return (
    <label className="grid gap-1 text-xs text-slate-600">
      {label}
      <textarea
        className="input min-h-12 resize-y bg-white"
        value={text}
        disabled={disabled}
        onChange={(event) => {
          setText(event.target.value);
          onChange(splitList(event.target.value));
        }}
      />
    </label>
  );
}

function OutcomePane({ title, outcome }: { title: string; outcome?: RegressionOutcome }) {
  const label = outcome ? (outcome.status === "pass" ? "통과" : outcome.status === "fail" ? "실패" : "오류") : "대기 중";
  const tone = outcome?.status === "pass" ? "text-emerald-700" : outcome ? "text-red-700" : "text-slate-400";
  return (
    <div className="min-w-0 border border-slate-200 bg-white p-2" style={{ borderRadius: 6 }}>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-600">{title}</span>
        <span className={`font-semibold ${tone}`}>{label}</span>
      </div>
      {outcome ? (
        <>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-xs leading-5 text-slate-700">
            {outcome.error || outcome.output || "출력 없음"}
          </pre>
          {outcome.checks.length ? (
            <ul className="mt-1 grid gap-0.5 text-[11px]">
              {outcome.checks.map((check) => (
                <li key={check.label} className={check.ok ? "text-emerald-700" : "text-red-700"}>
                  {check.ok ? "✓" : "✗"} {check.label}
                </li>
              ))}
            </ul>
          ) : null}
          {outcome.toolNames.length ? (
            <div className="mt-1 text-[11px] text-slate-500">실행된 도구: {outcome.toolNames.join(", ")}</div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
