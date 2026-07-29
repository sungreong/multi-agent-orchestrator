import type { ToolTestCaseDraft } from "./AdminToolsPanel";
import type { ToolTemplate } from "./toolTemplates";
import type { ToolTestCase } from "../../types/domain";

export function parseToolPayload(value: string) {
  try {
    const parsed = JSON.parse(value || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("테스트 payload는 JSON object여야 합니다.");
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "테스트 payload JSON을 확인하세요.");
  }
}

export function inputMessageFromPayload(payload: Record<string, unknown>) {
  return stringValue(payload.input)
    || stringValue(payload.input_message)
    || stringValue(payload.text)
    || stringValue(payload.query)
    || stringValue(payload.expression)
    || stringValue(payload.items)
    || stringValue(payload.rows);
}

export function payloadExampleFromSchema(schema: Record<string, unknown>, toolName: string) {
  const properties = schema.properties;
  if (properties && typeof properties === "object" && !Array.isArray(properties)) {
    const output: Record<string, unknown> = {};
    Object.entries(properties as Record<string, { type?: string; description?: string; default?: unknown }>).forEach(([key, value]) => {
      output[key] = value.default ?? exampleValueForKey(key, value.description, value.type, toolName);
    });
    return output;
  }
  if (Object.keys(schema).length) {
    return Object.fromEntries(
      Object.entries(schema).map(([key, value]) => [key, typeof value === "string" ? value : exampleValueForKey(key, "", typeof value, toolName)]),
    );
  }
  return { input: exampleValueForKey("input", "", "string", toolName) };
}

export function testCaseDraftFromPayload(payload: Record<string, unknown>, name = "기본 케이스", id = newTestCaseId()): ToolTestCaseDraft {
  return {
    id,
    name,
    inputMessage: inputMessageFromPayload(payload),
    payloadText: JSON.stringify(payload, null, 2),
    status: "idle",
    resultText: "",
    error: "",
    elapsedMs: null,
    executionBackend: "",
    runtimeMetadata: {},
  };
}

export function testCaseDraftsFromTemplate(template: ToolTemplate): ToolTestCaseDraft[] {
  return template.testCases.map((testCase) => ({
    ...testCaseDraftFromPayload(testCase.payload, testCase.name, testCase.id),
    inputMessage: testCase.inputMessage || inputMessageFromPayload(testCase.payload),
  }));
}

export function testCaseDraftsFromSaved(
  testCases: ToolTestCase[] | undefined,
  fallbackPayload: Record<string, unknown>,
) {
  const saved = testCases ?? [];
  if (!saved.length) return [testCaseDraftFromPayload(fallbackPayload)];
  return saved.map((testCase, index) => ({
    ...testCaseDraftFromPayload(testCase.payload ?? {}, testCase.name || `테스트 ${index + 1}`, testCase.id || `case-${index + 1}`),
    inputMessage: testCase.input_message || inputMessageFromPayload(testCase.payload ?? {}),
  }));
}

export function savedTestCasesFromDrafts(testCases: ToolTestCaseDraft[]) {
  return testCases.map((testCase, index) => {
    const payload = parseToolPayload(testCase.payloadText);
    return {
      id: testCase.id || `case-${index + 1}`,
      name: testCase.name.trim() || `테스트 ${index + 1}`,
      input_message: testCase.inputMessage.trim() || inputMessageFromPayload(payload),
      payload,
    };
  });
}

function newTestCaseId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `case-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function exampleValueForKey(key: string, description = "", type = "string", toolName = "") {
  const text = `${key} ${description} ${toolName}`.toLowerCase();
  if (type === "number" || type === "integer" || key === "k") return key === "k" ? 4 : 3;
  if (type === "boolean") return false;
  if (text.includes("계산") || text.includes("calculator") || text.includes("expression")) return "(12 + 8) / 5";
  if (text.includes("표") || text.includes("table") || text.includes("rows")) return "항목,담당자,상태\nAPI,Backend,진행중";
  if (text.includes("체크") || text.includes("checklist") || text.includes("items")) return "요구사항 확인\n테스트 실행\n배포 검토";
  if (text.includes("통계") || text.includes("text")) return "이 문장은 테스트용 텍스트입니다. 줄 수와 단어 수를 계산합니다.";
  if (text.includes("keyword")) return "urgent, risk, approval";
  if (text.includes("query")) return "사용자 질문";
  return "테스트 입력";
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}
