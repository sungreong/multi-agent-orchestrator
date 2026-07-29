import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentStudioDetailModal } from "./AgentStudioDetailModal";

describe("AgentStudioDetailModal", () => {
  it("renders selected agent detail as a dialog", () => {
    const html = renderToStaticMarkup(
      <AgentStudioDetailModal
        open
        title="정책 질의응답 에이전트"
        subtitle="게시됨 · 운영 중"
        onClose={() => undefined}
      >
        <div>설정 탭</div>
      </AgentStudioDetailModal>,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain("정책 질의응답 에이전트");
    expect(html).toContain("게시됨 · 운영 중");
    expect(html).toContain("설정 탭");
    expect(html).toContain('aria-label="닫기"');
  });

  it("renders nothing while closed", () => {
    const html = renderToStaticMarkup(
      <AgentStudioDetailModal open={false} title="닫힘" subtitle="" onClose={() => undefined}>
        <div>hidden</div>
      </AgentStudioDetailModal>,
    );

    expect(html).toBe("");
  });
});
