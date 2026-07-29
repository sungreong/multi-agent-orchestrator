import { describe, expect, it } from "vitest";
import { buildToolAiLineDiff } from "./ToolAiSuggestionDiffModal";

describe("ToolAiSuggestionDiffModal", () => {
  it("builds added and removed diff lines for AI suggestions", () => {
    const diff = buildToolAiLineDiff("def tool():\n    return None", "def tool():\n    return {\"ok\": True}");

    expect(diff.some((line) => line.type === "removed" && line.text.includes("return None"))).toBe(true);
    expect(diff.some((line) => line.type === "added" && line.text.includes('"ok"'))).toBe(true);
    expect(diff[0]).toEqual({ type: "context", text: "def tool():", oldLine: 1, newLine: 1 });
  });
});
