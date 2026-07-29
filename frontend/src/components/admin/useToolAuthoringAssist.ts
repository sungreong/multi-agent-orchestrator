import { useCallback, useState } from "react";
import { streamPost } from "../../api/client";
import type { ToolRuntimeInfo, ToolScriptValidationResult } from "../../api/endpoints";
import type { Agent, ToolExecutionStrategy } from "../../types/domain";
import type { ToastKind } from "../../stores/toastStore";
import {
  buildToolAuthoringPrompt,
  extractToolAiSuggestion,
  selectToolAuthoringAssistAgents,
} from "./toolAuthoringAssist";
import type { ToolAiAssistTarget, ToolAiSuggestion } from "./toolAuthoringAssist";
import type { ToolTestCaseDraft } from "./AdminToolsPanel";

type ToastInput = {
  kind: ToastKind;
  title: string;
  message?: string;
  durationMs?: number;
};

type ToolAuthoringAssistArgs = {
  adminAgents: Agent[];
  name: string;
  description: string;
  toolType: string;
  executionStrategy: ToolExecutionStrategy;
  groupName: string;
  packageNames: string[];
  script: string;
  inputSchema: Record<string, unknown>;
  timeout: number;
  testCases: ToolTestCaseDraft[];
  runtimeInfo?: ToolRuntimeInfo;
  validationResult: ToolScriptValidationResult | null;
  showToast: (toast: ToastInput) => void;
  setPackageNames: (value: string[]) => void;
  setScript: (value: string) => void;
  setInputSchema: (value: Record<string, unknown>) => void;
  setValidationResult: (value: ToolScriptValidationResult | null) => void;
};

export function useToolAuthoringAssist(args: ToolAuthoringAssistArgs) {
  const [toolAiOutput, setToolAiOutput] = useState("");
  const [toolAiRunning, setToolAiRunning] = useState(false);
  const [toolAiTarget, setToolAiTargetState] = useState<ToolAiAssistTarget>("code");
  const [toolAiInstruction, setToolAiInstructionState] = useState("");
  const [toolAiSuggestionDraft, setToolAiSuggestionDraft] = useState<ToolAiSuggestion | null>(null);

  const clearToolAiOutput = useCallback(() => {
    setToolAiOutput("");
    setToolAiSuggestionDraft(null);
  }, []);

  const setToolAiTarget = useCallback((target: ToolAiAssistTarget) => {
    setToolAiTargetState(target);
    setToolAiOutput("");
    setToolAiSuggestionDraft(null);
  }, []);

  const setToolAiInstruction = useCallback((value: string) => {
    setToolAiInstructionState(value);
  }, []);

  const runToolAuthoringAssist = useCallback(async () => {
    if (toolAiRunning) return;
    const toolAuthoringAgents = selectToolAuthoringAssistAgents(args.adminAgents);
    if (!toolAuthoringAgents.length) {
      args.showToast({
        kind: "warning",
        title: "툴 작성 전문 Agent가 아직 준비되지 않았습니다",
        message: "서버 시드가 반영된 뒤 다시 시도하세요.",
        durationMs: 6000,
      });
      return;
    }
    const input = buildToolAuthoringPrompt({
      target: toolAiTarget,
      userInstruction: toolAiInstruction,
      name: args.name,
      description: args.description,
      toolType: args.toolType,
      executionStrategy: args.executionStrategy,
      groupName: args.groupName,
      packageNames: args.packageNames,
      script: args.script,
      inputSchema: args.inputSchema,
      timeout: args.timeout,
      testCases: args.testCases,
      runtimeInfo: args.runtimeInfo,
      validationResult: args.validationResult,
    });
    setToolAiRunning(true);
    setToolAiOutput("");
    setToolAiSuggestionDraft(null);
    let output = "";
    let streamFailure = "";
    try {
      await streamPost(
        "/api/chat/runs/stream",
        {
          input_message: input,
          selected_agent_ids: toolAuthoringAgents.map((agent) => agent.id),
          execution_mode: toolAuthoringAgents.length > 1 ? "all_selected_multi_agent" : "single_agent",
        },
        (event, data) => {
          if (event === "token.delta") {
            output += String(data.token ?? "");
            setToolAiOutput(output);
          }
          if (event === "guardrail.blocked" || event === "run.failed") {
            output = String(data.error ?? data.errors ?? "실행이 중단되었습니다.");
            streamFailure = output;
            setToolAiOutput(output);
          }
          if (event === "run.completed" && !output) {
            output = String(data.final_answer ?? "");
            setToolAiOutput(output);
          }
        },
      );
      if (streamFailure) throw new Error(streamFailure);
      args.showToast({
        kind: "success",
        title: `${targetLabel(toolAiTarget)} 수정안 생성됨`,
        message:
          toolAuthoringAgents.length > 1
            ? "스키마/코드 전문 Agent가 함께 만든 제안입니다."
            : "제안 내용을 확인한 뒤 필요한 부분만 반영하세요.",
      });
    } catch (error) {
      args.showToast({
        kind: "error",
        title: "AI 수정안을 만들지 못했습니다",
        message: actionErrorMessage(error, "스트림 실행에 실패했습니다."),
        durationMs: 7000,
      });
    } finally {
      setToolAiRunning(false);
    }
  }, [args, toolAiInstruction, toolAiRunning, toolAiTarget]);

  const applyToolAiSuggestion = useCallback(() => {
    const suggestion = extractToolAiSuggestion(toolAiOutput, toolAiTarget);
    const canApply = toolAiTarget === "schema" ? Boolean(suggestion.inputSchema) : Boolean(suggestion.scriptCode);
    if (!canApply) {
      args.showToast({
        kind: "warning",
        title: "반영할 구조화 제안이 없습니다",
        message:
          toolAiTarget === "schema"
            ? "AI 답변의 tool_ai_suggestion.input_schema_json을 확인하세요."
            : "AI 답변의 tool_ai_suggestion.script_code 또는 Python 코드 블록을 확인하세요.",
        durationMs: 6000,
      });
      return;
    }
    setToolAiSuggestionDraft(suggestion);
  }, [args, toolAiOutput, toolAiTarget]);

  const confirmToolAiSuggestion = useCallback(() => {
    if (!toolAiSuggestionDraft) return;
    const applied: string[] = [];
    if (toolAiTarget === "schema" && toolAiSuggestionDraft.inputSchema) {
      args.setInputSchema(toolAiSuggestionDraft.inputSchema);
      applied.push("input_schema_json");
    }
    if (toolAiTarget === "code" && toolAiSuggestionDraft.scriptCode) {
      args.setScript(toolAiSuggestionDraft.scriptCode);
      applied.push("script_code");
    }
    if (!applied.length) return;
    setToolAiSuggestionDraft(null);
    args.setValidationResult(null);
    args.showToast({
      kind: "success",
      title: "AI 수정안 반영됨",
      message: `${applied.join(", ")} 값을 폼에 적용했습니다. 저장 전 코드 검사를 실행하세요.`,
    });
  }, [args, toolAiSuggestionDraft, toolAiTarget]);

  const cancelToolAiSuggestion = useCallback(() => {
    setToolAiSuggestionDraft(null);
  }, []);

  return {
    toolAiTarget,
    setToolAiTarget,
    toolAiInstruction,
    setToolAiInstruction,
    toolAiOutput,
    toolAiRunning,
    toolAiSuggestionDraft,
    clearToolAiOutput,
    runToolAuthoringAssist,
    applyToolAiSuggestion,
    confirmToolAiSuggestion,
    cancelToolAiSuggestion,
  };
}

function actionErrorMessage(error: unknown, fallback = "잠시 후 다시 시도하세요.") {
  return error instanceof Error ? error.message : fallback;
}

function targetLabel(target: ToolAiAssistTarget) {
  return target === "schema" ? "입력 스키마" : "코드";
}
