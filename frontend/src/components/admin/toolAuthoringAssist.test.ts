import { describe, expect, it } from "vitest";
import {
  TOOL_AUTHORING_AGENT_NAME,
  TOOL_CODE_AGENT_NAME,
  TOOL_SCHEMA_AGENT_NAME,
  buildToolAuthoringPrompt,
  extractToolAiSuggestion,
  selectToolAuthoringAssistAgents,
} from "./toolAuthoringAssist";

describe("toolAuthoringAssist", () => {
  it("builds a bounded prompt with package and validation context", () => {
    const prompt = buildToolAuthoringPrompt({
      target: "schema",
      userInstruction: "metadata는 선택값으로 두고 input 설명을 더 구체적으로 작성해줘.",
      name: "structured_input",
      description: "사용자 입력 구조화",
      toolType: "python",
      executionStrategy: "sandbox",
      groupName: "기본",
      packageNames: ["langchain"],
      script: "from langchain.tools import tool\n",
      inputSchema: { type: "object", properties: { input: { type: "string" } } },
      timeout: 3,
      testCases: [{ name: "basic", inputMessage: "정리해줘", payloadText: "{\"input\":\"정리해줘\"}" }],
      validationResult: {
        ok: false,
        message: "코드 검사 필요",
        error: "Import missing",
        details: {
          package_resolution: [{ name: "langchain", status: "available", reason: "카탈로그 사용 가능" }],
          diagnostics: [{ severity: "warning", source: "pyright", code: "x", message: "warn" }],
        },
      },
    });

    expect(prompt).toContain("Package context JSON");
    expect(prompt).toContain('"improvement_target": "schema"');
    expect(prompt).toContain('"user_instruction": "metadata는 선택값으로 두고 input 설명을 더 구체적으로 작성해줘."');
    expect(prompt).toContain("툴 스키마 생성 에이전트");
    expect(prompt).toContain("LangChain 툴 코드 작성 에이전트");
    expect(prompt).toContain("tool_ai_suggestion");
    expect(prompt).toContain("langchain");
    expect(prompt.length).toBeLessThanOrEqual(7900);
  });

  it("selects the two specialist agents for AI draft generation", () => {
    const selected = selectToolAuthoringAssistAgents([
      { id: "legacy", name: TOOL_AUTHORING_AGENT_NAME, visibility: "official", status: "published" },
      { id: "schema", name: TOOL_SCHEMA_AGENT_NAME, visibility: "official", status: "published" },
      { id: "code", name: TOOL_CODE_AGENT_NAME, visibility: "official", status: "published" },
    ]);

    expect(selected.map((agent) => agent.id)).toEqual(["schema", "code"]);
  });

  it("falls back to the legacy tool authoring agent before new seed data exists", () => {
    const selected = selectToolAuthoringAssistAgents([
      { id: "legacy", name: TOOL_AUTHORING_AGENT_NAME, visibility: "official", status: "published" },
      { id: "draft-schema", name: TOOL_SCHEMA_AGENT_NAME, visibility: "official", status: "draft" },
    ]);

    expect(selected.map((agent) => agent.id)).toEqual(["legacy"]);
  });

  it("extracts script and schema from an AI suggestion", () => {
    const suggestion = extractToolAiSuggestion(`
진단:
- 타입 수정 필요

\`\`\`python
from langchain import tool

@tool("structured_input")
def structured_input(input: str) -> dict:
    return {"content": input}
\`\`\`

\`\`\`json
{
  "input_schema_json": {
    "type": "object",
    "properties": {
      "input": {"type": "string"}
    },
    "required": ["input"]
  }
}
\`\`\`
`);

    expect(suggestion.scriptCode).toContain("from langchain.tools import tool");
    expect(suggestion.scriptCode).toContain("def structured_input");
    expect(suggestion.inputSchema?.required).toEqual(["input"]);
  });

  it("extracts only schema when the selected target is schema", () => {
    const suggestion = extractToolAiSuggestion(`
\`\`\`python
def should_not_apply(input: str) -> dict:
    return {"ignored": input}
\`\`\`

\`\`\`json
{
  "tool_ai_suggestion": {
    "target": "schema",
    "input_schema_json": {
      "type": "object",
      "properties": {
        "input": {
          "type": "string",
          "description": "사용자가 정리해 달라고 요청한 원문입니다."
        }
      },
      "required": ["input"]
    },
    "notes": ["설명 보강"]
  }
}
\`\`\`
`, "schema");

    expect(suggestion.target).toBe("schema");
    expect(suggestion.scriptCode).toBeUndefined();
    expect(suggestion.inputSchema?.required).toEqual(["input"]);
  });

  it("extracts code from structured JSON when the selected target is code", () => {
    const suggestion = extractToolAiSuggestion(`
\`\`\`json
{
  "tool_ai_suggestion": {
    "target": "code",
    "script_code": "from langchain import tool\\n\\n@tool(\\"structured_input\\")\\ndef structured_input(input: str) -> dict:\\n    return {\\"content\\": input}",
    "notes": ["import 보정"]
  }
}
\`\`\`
`, "code");

    expect(suggestion.target).toBe("code");
    expect(suggestion.scriptCode).toContain("from langchain.tools import tool");
    expect(suggestion.scriptCode).toContain("def structured_input");
    expect(suggestion.inputSchema).toBeUndefined();
  });
});
