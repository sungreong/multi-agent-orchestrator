import { useEffect, useState } from "react";
import type { AgentTestResult } from "../components/AgentTestResultPanel";

const MAX_LOGS_PER_VERSION = 12;
const STORAGE_PREFIX = "agent-studio-test-logs-v1";

export type AgentTestRunLog = {
  id: string;
  input: string;
  status: "success" | "error";
  output: string;
  error: string;
  startedAt: string;
  durationMs: number;
  modelLabel: string;
  promptAssetCount: number;
  toolCount: number;
  usedRealModel?: boolean;
  result?: AgentTestResult;
};

type TestLogMap = Record<string, AgentTestRunLog[]>;

export function useAgentStudioTestLogs(userId?: string) {
  const storageKey = `${STORAGE_PREFIX}:${userId ?? "anonymous"}`;
  const [logMap, setLogMap] = useState<TestLogMap>({});

  useEffect(() => {
    setLogMap(readLogs(storageKey));
  }, [storageKey]);

  function appendLog(versionId: string, log: AgentTestRunLog) {
    setLogMap((current) => {
      const next = {
        ...current,
        [versionId]: [log, ...(current[versionId] ?? [])].slice(0, MAX_LOGS_PER_VERSION),
      };
      writeLogs(storageKey, next);
      return next;
    });
  }

  function clearLogs(versionId: string) {
    setLogMap((current) => {
      const next = { ...current, [versionId]: [] };
      writeLogs(storageKey, next);
      return next;
    });
  }

  return { logMap, appendLog, clearLogs };
}

export function createAgentTestLog({
  input,
  result,
  error,
  startedAt,
  provider,
  modelName,
  promptAssetCount,
  toolCount,
}: {
  input: string;
  result?: AgentTestResult;
  error?: string;
  startedAt: number;
  provider: string;
  modelName: string;
  promptAssetCount: number;
  toolCount: number;
}): AgentTestRunLog {
  const model = result?.model_config ?? {};
  const resultProvider = stringValue(model.model_provider) || provider;
  const resultModel = stringValue(model.model_name) || modelName;
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `${startedAt}-${Math.random().toString(36).slice(2)}`,
    input,
    status: error ? "error" : "success",
    output: result?.output ?? "",
    error: error ?? "",
    startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    modelLabel: `${resultProvider} · ${resultModel}`,
    promptAssetCount: result?.prompt_asset_count ?? promptAssetCount,
    toolCount: result?.tool_count ?? toolCount,
    usedRealModel: result?.used_real_model,
    result,
  };
}

function readLogs(storageKey: string): TestLogMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLogs(storageKey: string, logs: TestLogMap) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(logs));
  } catch {
    // Local test history is helpful, but it should never block a test run.
  }
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}
