import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownViewer } from "./MarkdownViewer";

describe("MarkdownViewer", () => {
  it("renders GFM tables and task list checkboxes", () => {
    const html = renderToStaticMarkup(
      <MarkdownViewer
        content={[
          "# 작업 정리",
          "",
          "- [ ] 요구사항 확인",
          "- [x] 마크다운 렌더링 검증",
          "",
          "| 항목 | 상태 |",
          "| --- | --- |",
          "| 표 | 확인 |",
        ].join("\n")}
      />,
    );

    expect(html).toContain("<h1");
    expect(html).toContain("<table");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("checked");
    expect(html).not.toContain("- [ ]");
  });

  it("renders visible fenced code blocks with copy controls", () => {
    const html = renderToStaticMarkup(
      <MarkdownViewer content={["```ts", "const value = 1;", "```"].join("\n")} />,
    );

    expect(html).toContain("markdown-code-block");
    expect(html).toContain("const value = 1;");
    expect(html).toContain("복사");
  });

  it("can opt into preserving soft line breaks for chat messages", () => {
    const html = renderToStaticMarkup(
      <MarkdownViewer content={["첫 줄", "둘째 줄", "셋째 줄"].join("\n")} preserveLineBreaks />,
    );

    expect(html).toContain("markdown-viewer-preserve-breaks");
    expect(html).toContain(["첫 줄", "둘째 줄", "셋째 줄"].join("\n"));
  });
});
