import type { ToolRuntimeInfo, ToolScriptValidationResult } from "../../api/endpoints";
import type { Agent, ToolExecutionStrategy } from "../../types/domain";

export const TOOL_AUTHORING_AGENT_NAME = "툴 작성 도우미";
export const TOOL_SCHEMA_AGENT_NAME = "툴 스키마 생성 에이전트";
export const TOOL_CODE_AGENT_NAME = "LangChain 툴 코드 작성 에이전트";
export const TOOL_AUTHORING_SPECIALIST_AGENT_NAMES = [TOOL_SCHEMA_AGENT_NAME, TOOL_CODE_AGENT_NAME] as const;
const MAX_TOOL_AUTHORING_PROMPT_CHARS = 7900;
export type ToolAiAssistTarget = "code" | "schema";

type ToolAuthoringTestCase = {
  name: string;
  inputMessage: string;
  payloadText: string;
};

export type ToolAuthoringPromptInput = {
  target?: ToolAiAssistTarget;
  userInstruction?: string;
  name: string;
  description: string;
  toolType: string;
  executionStrategy: ToolExecutionStrategy;
  groupName: string;
  packageNames: string[];
  script: string;
  inputSchema: Record<string, unknown>;
  timeout: number;
  testCases: ToolAuthoringTestCase[];
  runtimeInfo?: ToolRuntimeInfo;
  validationResult: ToolScriptValidationResult | null;
};

export type ToolAiSuggestion = {
  target?: ToolAiAssistTarget;
  scriptCode?: string;
  packageNames?: string[];
  inputSchema?: Record<string, unknown>;
  notes?: string[];
};

type ToolAuthoringAgentCandidate = Pick<Agent, "id" | "name" | "visibility" | "status">;

export function selectToolAuthoringAssistAgents(agents: ToolAuthoringAgentCandidate[]) {
  const officialPublishedAgents = agents.filter(
    (agent) => agent.visibility === "official" && agent.status === "published",
  );
  const specialists = TOOL_AUTHORING_SPECIALIST_AGENT_NAMES.map((name) =>
    officialPublishedAgents.find((agent) => agent.name === name),
  ).filter((agent): agent is ToolAuthoringAgentCandidate => Boolean(agent));
  if (specialists.length === TOOL_AUTHORING_SPECIALIST_AGENT_NAMES.length) return specialists;

  const legacyAgent = officialPublishedAgents.find((agent) => agent.name === TOOL_AUTHORING_AGENT_NAME);
  return legacyAgent ? [legacyAgent] : [];
}

export function buildToolAuthoringPrompt(input: ToolAuthoringPromptInput) {
  const target = input.target ?? "code";
  const targetContext = {
    improvement_target: target,
    user_instruction: input.userInstruction?.trim() || "",
    apply_policy:
      target === "schema"
        ? "Improve only input_schema_json descriptions, supported JSON schema types, and required fields. Do not rewrite script_code."
        : "Improve only script_code and keep it compatible with the current input_schema_json. Do not rewrite input_schema_json unless absolutely required.",
  };
  const packageContext = {
    saved_package_names: input.packageNames,
    base_packages: input.runtimeInfo?.packages ?? [],
    runtime_package_catalog: truncateArray(input.runtimeInfo?.package_options ?? [], 80),
    package_resolution: input.validationResult?.details.package_resolution ?? [],
  };
  const validationContext = input.validationResult
    ? {
        ok: input.validationResult.ok,
        message: input.validationResult.message,
        error: input.validationResult.error,
        derived_schema: input.validationResult.details.derived_schema,
        contract_warnings: input.validationResult.details.contract_warnings ?? [],
        diagnostics: input.validationResult.details.diagnostics ?? [],
      }
    : null;
  const draftContext = {
    name: input.name,
    description: input.description,
    tool_type: input.toolType,
    execution_strategy: input.executionStrategy,
    group_name: input.groupName,
    timeout_seconds: input.timeout,
    saved_package_names: input.packageNames,
    input_schema_json: input.inputSchema,
    test_cases: input.testCases.map((testCase) => ({
      name: testCase.name,
      input_message: testCase.inputMessage,
      payload_json: safeJsonParse(testCase.payloadText),
    })),
  };
  const prompt = `Tool 등록 화면의 현재 초안을 검토하고 수정안을 제안해줘.

반드시 아래 패키지 카탈로그와 validation 결과를 기준으로 판단해줘. 패키지는 별도 선택하지 않으며 runtime_package_catalog에 있는 top-level 패키지만 코드에 사용해. 예: langchain.tools가 아니라 langchain.
LangChain decorator를 쓸 때는 반드시 from langchain.tools import tool 형태로 import해줘.
요청 대상은 improvement_target 하나뿐이야. code이면 script_code만, schema이면 input_schema_json만 개선해.
이 요청은 툴 스키마 생성 에이전트와 LangChain 툴 코드 작성 에이전트가 함께 검토하는 멀티에이전트 초안 생성 요청이야.
최종 답변에는 UI가 적용할 수 있는 tool_ai_suggestion JSON 코드 블록을 반드시 하나 이상 남겨줘.
user_instruction이 비어 있지 않으면 그 지시를 최우선으로 반영해. 설명을 길게 하지 말고, 요청한 방향에 맞는 정확한 script_code 또는 input_schema_json 값을 산출해.

# Improvement target JSON
\`\`\`json
${JSON.stringify(targetContext, null, 2)}
\`\`\`

# Tool draft JSON
\`\`\`json
${truncateText(JSON.stringify(draftContext, null, 2), 1600)}
\`\`\`

# Package context JSON
\`\`\`json
${truncateText(JSON.stringify(packageContext, null, 2), 1400)}
\`\`\`

# Validation context JSON
\`\`\`json
${truncateText(JSON.stringify(validationContext, null, 2), 1400)}
\`\`\`

# Current Python script
\`\`\`python
${truncateText(input.script, 4300)}
\`\`\`

# 원하는 출력
- 진단은 한국어 bullet 1-3개로만 짧게 작성해.
- 핵심 산출물은 설명이 아니라 UI가 그대로 반영할 값이야.
- 반드시 아래 형태의 JSON 코드 블록을 포함해. UI는 이 JSON을 먼저 파싱해서 반영해.
\`\`\`json
{
  "tool_ai_suggestion": {
    "target": "${target}",
    "script_code": "code 대상일 때만 전체 Python 코드를 문자열로 제공",
    "input_schema_json": {"schema": "schema 대상일 때만 객체로 제공"},
    "notes": ["반영 이유"]
  }
}
\`\`\`
- code 대상이면 사람이 읽기 쉬운 Python 코드 블록을 추가로 포함해도 됩니다.
- schema 대상이면 지원 타입은 string, number, integer, boolean, object, array만 사용해.`;

  return truncateText(prompt, MAX_TOOL_AUTHORING_PROMPT_CHARS);
}

export function extractToolAiSuggestion(text: string, preferredTarget?: ToolAiAssistTarget): ToolAiSuggestion {
  const suggestion: ToolAiSuggestion = {};
  let sawMismatchedStructuredTarget = false;

  for (const block of fencedBlocks(text, ["json"])) {
    const parsed = safeJsonParse(block);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const metadata = parsed as Record<string, unknown>;
      const structured = structuredSuggestionMetadata(metadata);
      const target = normalizeTarget(structured.target);
      if (target && !targetMatches(target, preferredTarget)) {
        sawMismatchedStructuredTarget = true;
        continue;
      }
      if (!suggestion.target && target) suggestion.target = target;
      const packageNames = normalizePackageNames(structured.package_names ?? metadata.package_names);
      if (packageNames.length) suggestion.packageNames = packageNames;
      const scriptCode = structured.script_code;
      if (preferredTarget !== "schema" && typeof scriptCode === "string" && scriptCode.trim()) {
        suggestion.scriptCode = normalizeSuggestedScript(scriptCode.trim());
      }
      const inputSchema = structured.input_schema_json;
      if (preferredTarget !== "code" && inputSchema && typeof inputSchema === "object" && !Array.isArray(inputSchema)) {
        suggestion.inputSchema = inputSchema as Record<string, unknown>;
      }
      if (Array.isArray(structured.notes)) {
        suggestion.notes = structured.notes.map((item) => String(item)).filter(Boolean);
      }
    }
  }

  const scriptCode = firstFencedBlock(text, ["python", "py"]);
  if (!suggestion.scriptCode && preferredTarget !== "schema" && !sawMismatchedStructuredTarget && scriptCode) {
    suggestion.scriptCode = normalizeSuggestedScript(scriptCode.trim());
  }

  if (!suggestion.packageNames) {
    const lineMatch = text.match(/package_names\s*[:=]\s*(\[[^\n\r]+\])/i);
    const parsed = lineMatch ? safeJsonParse(lineMatch[1]) : null;
    const packageNames = normalizePackageNames(parsed);
    if (packageNames.length) suggestion.packageNames = packageNames;
  }

  return suggestion;
}

function structuredSuggestionMetadata(metadata: Record<string, unknown>) {
  const nested = metadata.tool_ai_suggestion;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return metadata;
}

function normalizeTarget(value: unknown): ToolAiAssistTarget | undefined {
  return value === "code" || value === "schema" ? value : undefined;
}

function targetMatches(target: ToolAiAssistTarget, preferredTarget?: ToolAiAssistTarget) {
  return !preferredTarget || target === preferredTarget;
}

function firstFencedBlock(text: string, languages: string[]) {
  return fencedBlocks(text, languages)[0] ?? "";
}

function fencedBlocks(text: string, languages: string[]) {
  const languagePattern = languages.map((language) => escapeRegExp(language)).join("|");
  const regex = new RegExp(`\`\`\`(?:${languagePattern})\\s*([\\s\\S]*?)\`\`\``, "gi");
  const blocks: string[] = [];
  for (const match of text.matchAll(regex)) {
    if (match[1]?.trim()) blocks.push(match[1].trim());
  }
  return blocks;
}

function safeJsonParse(value: string) {
  try {
    return JSON.parse(value || "{}") as unknown;
  } catch {
    return null;
  }
}

function normalizePackageNames(value: unknown) {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((item) => String(item).trim())
        .map((item) => item.split(".")[0])
        .filter((item) => /^[a-zA-Z0-9_.-]+$/.test(item)),
    ),
  ).sort();
}

function normalizeSuggestedScript(value: string) {
  return value.replace(/^from\s+langchain\s+import\s+tool\s*$/m, "from langchain.tools import tool");
}

function truncateArray<T>(items: T[], limit: number) {
  return items.length > limit ? items.slice(0, limit) : items;
}

function truncateText(value: string, limit: number) {
  if (value.length <= limit) return value;
  const headLength = Math.floor(limit * 0.65);
  const tailLength = Math.max(0, limit - headLength - 42);
  return `${value.slice(0, headLength)}\n...중간 생략...\n${value.slice(value.length - tailLength)}`;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
