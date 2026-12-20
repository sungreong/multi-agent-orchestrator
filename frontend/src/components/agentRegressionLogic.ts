import type { AgentTestResult } from "./AgentTestResultPanel";

export const REGRESSION_CONCURRENCY = 2;
export const MAX_REGRESSION_CASES = 30;
const STORAGE_PREFIX = "agent-regression-suite-v1";

export type RegressionCase = {
  id: string;
  input: string;
  expectedPhrases: string[];
  expectedTools: string[];
  expectedCitations: string[];
};

export type RegressionSuite = {
  allowTools: boolean;
  cases: RegressionCase[];
};

export type RegressionCheck = { label: string; ok: boolean };

export type RegressionOutcome = {
  status: "pass" | "fail" | "error";
  output: string;
  error: string;
  checks: RegressionCheck[];
  toolNames: string[];
  durationMs: number;
};

export type RegressionVerdict = "regression" | "improved" | "same_pass" | "same_fail" | "incomplete";

export const emptySuite = (): RegressionSuite => ({ allowTools: false, cases: [] });

export function newCase(partial: Partial<RegressionCase> = {}): RegressionCase {
  return {
    id: `case-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    input: "",
    expectedPhrases: [],
    expectedTools: [],
    expectedCitations: [],
    ...partial,
  };
}

export function suiteStorageKey(userId: string | undefined, agentId: string) {
  return `${STORAGE_PREFIX}:${userId ?? "anonymous"}:${agentId}`;
}

export function splitList(text: string): string[] {
  return text.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function parseSuite(raw: string | null): RegressionSuite {
  if (!raw) return emptySuite();
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object") return emptySuite();
    const record = data as Record<string, unknown>;
    const cases = Array.isArray(record.cases) ? record.cases : [];
    return {
      allowTools: record.allowTools === true,
      cases: cases
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .slice(0, MAX_REGRESSION_CASES)
        .map((item) => ({
          id: typeof item.id === "string" && item.id ? item.id : newCase().id,
          input: typeof item.input === "string" ? item.input : "",
          expectedPhrases: stringList(item.expectedPhrases),
          expectedTools: stringList(item.expectedTools),
          expectedCitations: stringList(item.expectedCitations),
        })),
    };
  } catch {
    return emptySuite();
  }
}

export function readSuite(key: string): RegressionSuite {
  try {
    return parseSuite(window.localStorage.getItem(key));
  } catch {
    return emptySuite();
  }
}

export function writeSuite(key: string, suite: RegressionSuite) {
  try {
    window.localStorage.setItem(key, JSON.stringify(suite));
  } catch {
    // 저장 공간 부족/차단 시 현재 세션에서만 유지합니다.
  }
}

function includesFold(haystack: string, needle: string) {
  return haystack.toLocaleLowerCase().includes(needle.toLocaleLowerCase());
}

function toolText(result: AgentTestResult) {
  return (result.tool_results ?? [])
    .map((tool) => `${tool.output_text ?? ""} ${typeof tool.result === "string" ? tool.result : JSON.stringify(tool.result ?? "")}`)
    .join("\n");
}

export function evaluateCase(
  testCase: RegressionCase,
  result: AgentTestResult,
  allowTools: boolean,
  durationMs = 0,
): RegressionOutcome {
  const output = result.output ?? "";
  const toolResults = result.tool_results ?? [];
  const checks: RegressionCheck[] = testCase.expectedPhrases.map((phrase) => ({
    label: `문구 포함: ${phrase}`,
    ok: includesFold(output, phrase),
  }));
  if (allowTools) {
    for (const tool of testCase.expectedTools) {
      checks.push({
        label: `도구 성공: ${tool}`,
        ok: toolResults.some((item) => item.ok && (item.tool_name === tool || item.tool_id === tool)),
      });
    }
    const evidence = `${output}\n${toolText(result)}`;
    for (const citation of testCase.expectedCitations) {
      checks.push({ label: `출처 포함: ${citation}`, ok: includesFold(evidence, citation) });
    }
  }
  return {
    status: checks.every((check) => check.ok) ? "pass" : "fail",
    output,
    error: "",
    checks,
    toolNames: toolResults.map((item) => item.tool_name),
    durationMs,
  };
}

export function errorOutcome(message: string, durationMs = 0): RegressionOutcome {
  return { status: "error", output: "", error: message, checks: [], toolNames: [], durationMs };
}

export function classifyVerdict(draft?: RegressionOutcome, published?: RegressionOutcome): RegressionVerdict {
  if (!draft || !published) return "incomplete";
  const draftPass = draft.status === "pass";
  const publishedPass = published.status === "pass";
  if (publishedPass && !draftPass) return "regression";
  if (!publishedPass && draftPass) return "improved";
  return draftPass ? "same_pass" : "same_fail";
}

export const verdictLabels: Record<RegressionVerdict, string> = {
  regression: "회귀",
  improved: "개선",
  same_pass: "동일(통과)",
  same_fail: "동일(실패)",
  incomplete: "미완료",
};

/** 최대 limit개까지 동시에 실행하고, signal이 중단되면 새 작업을 시작하지 않습니다. */
export async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
  signal?: AbortSignal,
) {
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (!signal?.aborted && next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(lanes);
}
