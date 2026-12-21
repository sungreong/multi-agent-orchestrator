import { describe, expect, it } from "vitest";
import { boardPath, initialScope, similarRequests } from "./requestBoard";

describe("공동 개발 게시판", () => {
  it("내 요청, 받은 문의와 공개 요청을 각각 별도 API에서 조회한다", () => {
    expect(boardPath(initialScope("?scope=mine"), false)).toBe("/api/development-requests");
    expect(boardPath("received", false)).toBe("/api/request-board/received");
    expect(boardPath("watch", false)).toBe("/api/request-board");
    expect(initialScope("?scope=admin")).toBe("public");
    expect(boardPath("public", true)).toBe("/api/admin/development-requests");
  });
  it("공개 요약과 제목의 검색어가 많이 겹치는 순서로 추천한다", () => {
    const rows = [
      { id: "1", title: "규정", public_summary: "문서" },
      { id: "2", title: "검색 결과", public_summary: "규정 근거" },
      { id: "3", title: "새 도구", public_summary: "달력" },
    ];
    expect(similarRequests("규정 근거", rows).map(r => r.id)).toEqual(["2", "1"]);
    expect(similarRequests("", rows)).toEqual([]);
  });
});
