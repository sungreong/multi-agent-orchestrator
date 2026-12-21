import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { toStreamEvent } from "../pages/chatStreamEvents";
import { DocumentProgress } from "./DocumentProgress";
import { DocumentReferencesPanel } from "./DocumentReferencesPanel";
import { DocumentSearchMode, savedMode } from "./DocumentSearchMode";

describe("document research", () => {
  it("defaults older versions to auto and labels all four modes", () => {
    const html = renderToStaticMarkup(<DocumentSearchMode searchMode={savedMode(null)} onSearchMode={() => {}} />);
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    expect(html).toContain("심층 조사");
    expect(savedMode(undefined)).toBe("auto");
    expect(savedMode("quick")).toBe("quick");
  });

  it("reports quote mismatches separately from successful calls", () => {
    const data = { tool_type: "grep", operation: "verify_evidence" };
    const html = renderToStaticMarkup(<DocumentProgress events={[
      toStreamEvent("tool.started", data),
      toStreamEvent("tool.completed", { ...data, ok: true, verified: false }),
      toStreamEvent("tool.started", { tool_type: "rag" }),
    ]} />);
    expect(html).toContain("인용문 대조 · 불일치");
    expect(html).toContain("관련 문단 검색 · 진행 중");
    expect(html).toContain("1건 처리");
  });

  it("shows a version comparison and distinguishes deleted and added lines", () => {
    const event = toStreamEvent("tool.started", { tool_type: "grep", operation: "compare_document_versions" });
    expect(renderToStaticMarkup(<DocumentProgress events={[event]} />)).toContain("문서 버전 비교");
    const html = renderToStaticMarkup(<DocumentReferencesPanel panel={{ messageLabel: "비교", references: [{
      file_name: "규정.md", prompt_asset_id: "a", tool_type: "grep", chunk_index: 0, score: 0,
      matched_keywords: ["버전 비교"], content: "v1 → v3\n-7일\n+30일",
    }] }} onClose={() => {}} />);
    expect(html).toContain("bg-rose-50");
    expect(html).toContain("bg-emerald-50");
  });

  it("marks the matched line inside escaped source text", () => {
    const html = renderToStaticMarkup(<DocumentReferencesPanel panel={{
      messageLabel: "답변 1",
      references: [{ file_name: "규정.md", prompt_asset_id: "a", tool_type: "grep",
        content: "기준\n<환불>", chunk_index: 0, score: 0, start_line: 7, end_line: 8,
        matched_lines: [{ line: 8, text: "<환불>" }] }],
    }} onClose={() => {}} />);
    expect(html).toMatch(/<mark[^>]*>.*8.*&lt;환불&gt;<\/mark>/);
  });
});
