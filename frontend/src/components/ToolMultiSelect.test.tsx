import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolMultiSelect } from "./ToolMultiSelect";
import type { ToolSummary } from "../types/domain";

const tools: ToolSummary[] = Array.from({ length: 6 }, (_, index) => ({
  id: `tool-${index + 1}`,
  name: `업무 툴 ${index + 1}`,
  description: `업무 처리 내용을 자세히 확인하는 툴 ${index + 1}`,
  tool_type: "python",
  execution_strategy: "sandbox",
  group_name: index < 3 ? "Gmail" : "문서 작성",
  package_names: index === 0 ? ["json"] : [],
  version_number: 1,
  status: "active",
  timeout_seconds: 3,
}));

describe("ToolMultiSelect", () => {
  it("renders tools as a paged vertical list", () => {
    const html = renderToStaticMarkup(
      <ToolMultiSelect
        label="연결 툴"
        tools={tools}
        selectedToolIds={["tool-1"]}
        defaultPageSize={5}
        onChange={() => undefined}
      />,
    );

    expect(html).toContain("연결 툴");
    expect(html).toContain("업무 처리 내용을 자세히 확인하는 툴 1");
    expect(html).toContain("업무 처리 내용을 자세히 확인하는 툴 5");
    expect(html).not.toContain("업무 처리 내용을 자세히 확인하는 툴 6");
    expect(html).toContain("툴 1-5 / 6");
  });

  it("explains required document search tools by role", () => {
    const documentTools: ToolSummary[] = [
      { ...tools[0], id: "rag-tool", name: "RAG 검색", tool_type: "rag", execution_strategy: "host_context" },
      { ...tools[1], id: "grep-tool", name: "Grep 검색", tool_type: "grep", execution_strategy: "host_context" },
    ];
    const html = renderToStaticMarkup(
      <ToolMultiSelect
        label="연결 툴"
        tools={documentTools}
        selectedToolIds={["rag-tool", "grep-tool"]}
        requiredToolIds={["rag-tool", "grep-tool"]}
        onChange={() => undefined}
      />,
    );

    expect(html).toContain("질문 의미와 가까운 문서 청크 검색");
    expect(html).toContain("정확 키워드의 줄과 제목 문맥 검색");
    expect(html).toContain("문서 버전·이력");
  });

  it("shows tool groups for bulk selection", () => {
    const html = renderToStaticMarkup(
      <ToolMultiSelect
        label="연결 툴"
        tools={tools}
        selectedToolIds={["tool-1", "tool-2"]}
        onChange={() => undefined}
      />,
    );

    expect(html).toContain("툴 그룹");
    expect(html).toContain("Gmail");
    expect(html).toContain("2/3");
    expect(html).toContain("문서 작성");
  });
});
