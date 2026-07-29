import { testAdminTool } from "../../api/endpoints";
import type { ToastKind } from "../../stores/toastStore";
import { inputMessageFromPayload, parseToolPayload } from "./toolTestCaseDrafts";
import type { ToolTestCaseDraft } from "./AdminToolsPanel";

type ToastInput = {
  kind: ToastKind;
  title: string;
  message?: string;
  durationMs?: number;
};

type ToolTestRunnerArgs = {
  selectedToolId: string | null;
  testCases: ToolTestCaseDraft[];
  updateTestCase: (id: string, patch: Partial<ToolTestCaseDraft>) => void;
  showToast: (toast: ToastInput) => void;
};

export function useToolTestRunner({ selectedToolId, testCases, updateTestCase, showToast }: ToolTestRunnerArgs) {
  async function runToolTestCase(caseId: string) {
    if (!selectedToolId) return;
    const testCase = testCases.find((item) => item.id === caseId);
    if (!testCase) return;
    try {
      updateTestCase(caseId, { status: "running", resultText: "", error: "", elapsedMs: null, executionBackend: "", runtimeMetadata: {} });
      const payload = parseToolPayload(testCase.payloadText);
      const inputMessage = testCase.inputMessage.trim() || inputMessageFromPayload(payload);
      const result = await testAdminTool(selectedToolId, inputMessage, payload);
      updateTestCase(caseId, {
        status: result.ok ? "success" : "error",
        resultText: JSON.stringify(result, null, 2),
        error: result.error,
        elapsedMs: result.elapsed_ms,
        executionBackend: result.execution_backend,
        runtimeMetadata: result.runtime_metadata,
      });
      showToast({
        kind: result.ok ? "success" : "warning",
        title: result.ok ? "Tool 테스트 성공" : "Tool 테스트 실패",
        message: result.ok ? `${testCase.name} · ${result.elapsed_ms}ms` : result.error || `${testCase.name} 결과를 확인하세요.`,
        durationMs: 5000,
      });
    } catch (error) {
      updateTestCase(caseId, {
        status: "error",
        resultText: "",
        error: actionErrorMessage(error, "테스트 실행에 실패했습니다."),
        elapsedMs: null,
        executionBackend: "",
        runtimeMetadata: {},
      });
      showToast({
        kind: "error",
        title: "Tool 테스트 실패",
        message: actionErrorMessage(error, "테스트 실행에 실패했습니다."),
        durationMs: 7000,
      });
    }
  }

  async function runAllToolTestCases() {
    if (!selectedToolId || !testCases.length) return;
    let successCount = 0;
    let failureCount = 0;
    for (const testCase of testCases) {
      updateTestCase(testCase.id, { status: "running", resultText: "", error: "", elapsedMs: null, executionBackend: "", runtimeMetadata: {} });
      try {
        const payload = parseToolPayload(testCase.payloadText);
        const inputMessage = testCase.inputMessage.trim() || inputMessageFromPayload(payload);
        const result = await testAdminTool(selectedToolId, inputMessage, payload);
        if (result.ok) successCount += 1;
        else failureCount += 1;
        updateTestCase(testCase.id, {
          status: result.ok ? "success" : "error",
          resultText: JSON.stringify(result, null, 2),
          error: result.error,
          elapsedMs: result.elapsed_ms,
          executionBackend: result.execution_backend,
          runtimeMetadata: result.runtime_metadata,
        });
      } catch (error) {
        failureCount += 1;
        updateTestCase(testCase.id, {
          status: "error",
          resultText: "",
          error: actionErrorMessage(error, "테스트 실행에 실패했습니다."),
          elapsedMs: null,
          executionBackend: "",
          runtimeMetadata: {},
        });
      }
    }
    showToast({
      kind: failureCount ? "warning" : "success",
      title: "Tool 테스트 목록 실행 완료",
      message: `${successCount}개 성공, ${failureCount}개 실패`,
      durationMs: 6000,
    });
  }

  return { runToolTestCase, runAllToolTestCases };
}

function actionErrorMessage(error: unknown, fallback = "잠시 후 다시 시도하세요.") {
  return error instanceof Error ? error.message : fallback;
}
