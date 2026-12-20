import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_STARTER_TEMPLATES } from "../components/AgentStarterTemplates";
import { missingField, readCreation, storeCreation, templateChanged, type Creation } from "./studioCreation";

const initial = AGENT_STARTER_TEMPLATES[0];
const draft: Creation = {
  name: initial.name, description: initial.shortDescription, prompt: initial.prompt,
  exampleQuestions: initial.exampleQuestions, testInput: initial.testInput,
  selectedStarterTemplateId: initial.id, selectedToolIds: ["tool-1"],
  modelName: "model", modelProvider: "provider", temperature: 0.3, maxOutputTokens: 900,
};

describe("Studio first draft", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requires confirmation when any user-authored content differs", () => {
    expect(templateChanged(draft, initial)).toBe(false);
    for (const edit of [{ name: "업무" }, { description: "" }, { prompt: "작성 중" }, { exampleQuestions: ["변경"] }]) {
      expect(templateChanged({ ...draft, ...edit }, initial)).toBe(true);
    }
  });

  it("explains required fields and counts trimmed characters", () => {
    expect(missingField("이름", "설명", " " + "가".repeat(39), ["질문"], true)).toContain("1자 더");
    expect(missingField("이름", "설명", "가".repeat(40), ["  "], true)).toContain("예시 질문");
    expect(missingField("이름", "설명", draft.prompt, ["질문"], false)).toContain("관리자");
    for (const t of AGENT_STARTER_TEMPLATES) {
      expect(t.prompt).toMatch(/[가-힣]/);
      expect(missingField(t.name, t.shortDescription, t.prompt, t.exampleQuestions, true)).toBe("");
    }
  });

  it("restores only the current user's draft and clears it after saving", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    expect(storeCreation("a", draft)).toBe(true);
    expect(readCreation("b")).toBeNull();
    expect(readCreation("a")).toEqual(draft);
    storeCreation("a", null);
    expect(readCreation("a")).toBeNull();
  });

  it("handles malformed snapshots and unavailable storage", () => {
    for (const bad of ["{", "[]", JSON.stringify({ ...draft, exampleQuestions: [null] })]) {
      vi.stubGlobal("sessionStorage", { getItem: () => bad });
      expect(readCreation("a")).toBeNull();
      expect(storeCreation("a", draft)).toBe(false);
    }
  });
});
