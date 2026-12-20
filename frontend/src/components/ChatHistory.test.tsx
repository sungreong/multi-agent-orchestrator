import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatSession } from "../types/domain";
import { ChatHistory } from "./ChatHistory";

const props = {
  activeId: "0",
  loading: false,
  failed: false,
  deleting: false,
  onOpen: vi.fn(),
  onRetry: vi.fn(),
  onDelete: vi.fn(),
};

describe("ChatHistory", () => {
  it("distinguishes loading and failed requests from an empty account", () => {
    const loading = renderToStaticMarkup(<ChatHistory {...props} loading />);
    const failed = renderToStaticMarkup(<ChatHistory {...props} failed />);
    expect(loading).toContain("이력을 불러오는 중");
    expect(failed).toContain("다시 시도");
    expect(failed).not.toContain("첫 메시지");
    expect(renderToStaticMarkup(<ChatHistory {...props} />)).toContain("첫 메시지");
  });

  it("limits the initial rows and identifies the active conversation", () => {
    const sessions: ChatSession[] = Array.from({ length: 55 }, (_, index) => ({
      id: String(index),
      title: `대화 ${index}`,
      created_at: "2026-08-30T12:00:00Z",
      updated_at: "2026-08-30T12:00:00Z",
      owner_user_id: "owner",
      selected_agents: [],
    }));
    const html = renderToStaticMarkup(<ChatHistory {...props} sessions={sessions} />);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("대화 39");
    expect(html).not.toContain("대화 40");
    expect(html).toContain("더 보기 (15)");
    expect(html).not.toContain("전체 삭제");
  });

  it("exposes a live status region and a toggle for selection mode", () => {
    const html = renderToStaticMarkup(<ChatHistory {...props} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain("선택 삭제");
  });
});
