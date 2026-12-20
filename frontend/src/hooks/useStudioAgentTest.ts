import { useRef, useState } from "react";
import { apiFetch } from "../api/client";
import type { AgentTestResult } from "../components/AgentTestResultPanel";
import type { Agent, AgentVersion } from "../types/domain";
import { createAgentTestLog, type AgentTestRunLog, useAgentStudioTestLogs } from "./useAgentStudioTestLogs";

type Options = {
  userId?: string;
  selected: Agent | null;
  selectedVersion?: AgentVersion;
  selectedCanTest: boolean;
  testInput: string;
  setTestInput: (input: string) => void;
  toolIds?: string[];
  modelProvider: string;
  modelName: string;
};

export function useStudioAgentTest({
  userId, selected, selectedVersion, selectedCanTest, testInput, setTestInput,
  toolIds, modelProvider, modelName,
}: Options) {
  const [testResult, setTestResult] = useState<AgentTestResult | null>(null);
  const [testError, setTestError] = useState("");
  const [testingAgent, setTestingAgent] = useState(false);
  const [activeTestLogId, setActiveTestLogId] = useState<string | null>(null);
  const { logMap: testLogMap, appendLog: appendTestLog, clearLogs: clearTestLogs } = useAgentStudioTestLogs(userId);
  const selectedTestLogs = selectedVersion?.id ? testLogMap[selectedVersion.id] ?? [] : [];

  const generation = useRef(0);
  function resetTest() {
    generation.current++;
    setTestingAgent(false);
    setTestError("");
    setTestResult(null);
    setActiveTestLogId(null);
  }

  async function testAgent() {
    if (!selected || !selectedCanTest || testingAgent || !testInput.trim()) return;
    resetTest();
    const run = generation.current;
    setTestingAgent(true);
    const context = {
      input: testInput.trim(),
      startedAt: Date.now(),
      provider: modelProvider,
      modelName,
      promptAssetCount: selectedVersion?.prompt_assets.length ?? 0,
      toolCount: toolIds?.length ?? selectedVersion?.tools.length ?? 0,
    };
    let log: AgentTestRunLog;
    try {
      const result = await runToolSelectionTest(context.input, toolIds);
      log = createAgentTestLog({ ...context, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "테스트 실행에 실패했습니다.";
      log = createAgentTestLog({ ...context, error: message });
    } finally {
      if (run === generation.current) setTestingAgent(false);
    }
    if (selectedVersion?.id) appendTestLog(selectedVersion.id, log);
    if (run !== generation.current) return;
    setTestResult(log.result ?? null);
    setTestError(log.error);
    setActiveTestLogId(log.id);
  }

  async function runToolSelectionTest(input: string, toolIds?: string[]) {
    if (!selected || !selectedCanTest) {
      throw new Error("선택한 버전은 테스트할 수 없습니다.");
    }
    return apiFetch<AgentTestResult>(`/api/agents/${selected.id}/test-run`, {
      method: "POST",
      body: JSON.stringify({ input_message: input, version_id: selectedVersion?.id, tool_ids: toolIds }),
    });
  }

  function selectTestLog(log: AgentTestRunLog) {
    setActiveTestLogId(log.id);
    setTestInput(log.input);
    setTestResult(log.result ?? null);
    setTestError(log.error);
  }

  function clearSelectedTestLogs() {
    if (!selectedVersion?.id) return;
    clearTestLogs(selectedVersion.id);
    setActiveTestLogId(null);
  }

  return {
    selectedTestLogs, activeTestLogId, testResult, testError, testingAgent,
    testAgent, runToolSelectionTest, selectTestLog, clearSelectedTestLogs, resetTest,
  };
}
