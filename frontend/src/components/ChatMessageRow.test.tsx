import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatMessageRow } from "./ChatMessageRow";

describe("ChatMessageRow", () => {
  it("renders a visible copy action for assistant answers", () => {
    const html = renderToStaticMarkup(
      <ChatMessageRow
        message={{ role: "assistant", content: "답변입니다." }}
        onOpenReferences={() => undefined}
      />,
    );

    expect(html).toContain('aria-label="답변 복사"');
    expect(html).toContain("답변입니다.");
    expect(html).toContain("chat-message-bubble");
    expect(html).not.toContain("markdown-viewer-preserve-breaks");
    expect(html).not.toContain("overflow-x-auto");
  });

  it("does not render the assistant copy action on user messages", () => {
    const html = renderToStaticMarkup(
      <ChatMessageRow
        message={{ role: "user", content: "질문입니다." }}
        onOpenReferences={() => undefined}
      />,
    );

    expect(html).not.toContain("복사");
    expect(html).toContain("질문입니다.");
  });

  it("renders a run trace action for assistant messages with a run id", () => {
    const html = renderToStaticMarkup(
      <ChatMessageRow
        message={{ role: "assistant", content: "답변입니다.", run_id: "run-1" }}
        onOpenReferences={() => undefined}
        onOpenTrace={() => undefined}
      />,
    );

    expect(html).toContain("호출 상세");
    expect(html).toContain("에이전트 호출 상세");
  });

  it("preserves the typed line structure inside chat bubbles", () => {
    const content = ["ㅁㄴㅇㅁㄴㅇ", "ㅁㄴㅇㅁㄴㅇ", "ㅁㄴㅇㅁㄴㅇ 정책 담당은 누구야?"].join("\n");
    const html = renderToStaticMarkup(
      <ChatMessageRow
        message={{ role: "user", content }}
        onOpenReferences={() => undefined}
      />,
    );

    expect(html).toContain("markdown-viewer-preserve-breaks");
    expect(html).toContain(content);
  });

  it("offers comparison and retry without feedback for interrupted answers", () => {
    const html = renderToStaticMarkup(
      <ChatMessageRow
        message={{ role: "assistant", content: "실행 취소", run_id: "run-2", failed: true }}
        onOpenReferences={() => undefined}
        onRetryAgent={() => true}
      />,
    );
    expect(html).toContain("답변 비교");
    expect(html).toContain("이슈 신고");
    expect(html).not.toContain("답변 평가");
  });

  it("offers feedback and comparison for completed answers", () => {
    const html = renderToStaticMarkup(
      <ChatMessageRow
        message={{ role: "assistant", content: "결과", run_id: "run-3" }}
        onOpenReferences={() => undefined}
        onRetryAgent={() => true}
      />,
    );
    expect(html).toContain("답변 비교");
    expect(html).toContain('aria-label="답변 평가"');
  });
});
