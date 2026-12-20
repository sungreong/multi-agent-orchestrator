import { describe, expect, it, vi } from "vitest";
import { allowedOrders, boardRows, defaults, loadFilters, type Order } from "./boardFilters";
import type { Ticket } from "./requestBoard";

const first: Ticket = {
  id: "1", title: "문서 검색", requester: "A", assignee: "관리자", assignee_id: "admin", status: "working",
  revision: 1, created_at: "2026-12-01T04:00:00", updated_at: "2026-12-13T04:00:00Z", category: "bug",
  public_summary: "검색 오류", progress: 10, due_date: "2026-12-20", release: null, priority: "urgent", likes: 5, views: 1,
  events: [{ action: "note", note: "확인", at: "2026-12-13T04:00:00Z", actor: "담당자", assignee: "관리자" }],
};
const second: Ticket = { ...first, id: "2", created_at: "2026-12-11T04:00:00Z", updated_at: "2026-12-12T04:00:00",
  status: "open", assignee: null, assignee_id: null, events: [], views: 50, likes: 0, comments: 2,
  last_comment_at: "2026-12-15T04:00:00Z", priority: "normal", progress: 70, category: "tool", due_date: null };
const rows = [second, first];
const ids = (order: Order, items = rows) => boardRows(items, { ...defaults, order }, "").visible.map(t => t.id);

describe("게시판 정렬과 필터", () => {
  it("최근 변경, 등록, 댓글 활동, 답변과 지표를 구분한다", () => {
    for (const order of ["recent", "oldest", "reply", "popular", "priority", "due", "waiting"] as const) {
      expect(ids(order)).toEqual(["1", "2"]);
    }
    for (const order of ["activity", "newest", "views", "comments", "progress", "status"] as const) {
      expect(ids(order)).toEqual(["2", "1"]);
    }
    expect(rows[0]).toBe(second);
  });
  it("완료는 미처리에서 후순위이며 재접수부터 기간을 다시 센다", () => {
    expect(ids("waiting", [{ ...first, status: "done" }, second])).toEqual(["2", "1"]);
    expect(ids("waiting", [{ ...first, events: [{ ...first.events![0], action: "reopen" }] }, second])).toEqual(["2", "1"]);
  });
  it("사용자 현지 등록일의 양쪽 경계를 포함하고 검색과 유형, 담당, 상태 필터를 함께 적용한다", () => {
    const today = new Date("2026-12-11T04:00:00Z");
    const filters = { ...defaults, mine: true, category: "bug", priority: "urgent", status: "working" };
    expect(boardRows(rows, filters, "오류", "admin").visible).toEqual([first]);
    expect(boardRows(rows, filters, "오류", "other").visible).toHaveLength(0);
    expect(boardRows(rows, { ...defaults, assignee: "unassigned" }, "").visible).toEqual([second]);
    expect(boardRows(rows, { ...defaults, period: "today" }, "", "", today).visible).toEqual([second]);
    const boundary = new Date(2026, 11, 11, 23, 59, 59).toISOString();
    expect(boardRows([{ ...second, created_at: boundary }], { ...defaults, period: "range", start: "2026-12-11", end: "2026-12-11" }, "").visible).toHaveLength(1);
  });
  it("저장한 조건이 손상되거나 권한 범위를 벗어나면 기본값을 쓴다", () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "bad" ? "{" : '{"order":"priority","mine":true}' });
    try {
      expect(loadFilters("bad", "mine")).toEqual(defaults);
      expect(loadFilters("admin", "admin").order).toBe("priority");
      expect(loadFilters("admin", "public")).toEqual(defaults);
      expect(allowedOrders("received")).not.toContain("popular");
    } finally { vi.unstubAllGlobals(); }
  });
});
