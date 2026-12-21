import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownChanges, markdownChanges, filterChanges, indexChanges } from "./MarkdownChanges";
import { unifiedRows, visibleRows } from "./UnifiedDiff";
import { labelsFrom, matchesDocument } from "./DocumentLabels";
import { documentChanges } from "./DocumentReleaseReview";

describe("문서 버전 관리", () => {
  it("전체 비교는 원래 줄 번호와 새 줄 번호, 빈 줄과 변경 없는 문장까지 보존한다", () => {
    const before = "# 안내\n\n7일\n끝\n삭제\n";
    const after = "# 안내\n\n30일\n추가\n끝\n";
    const rows = unifiedRows(before, after);
    expect(rows.map(r => [r.old, r.next])).toEqual([
      [1, 1], [2, 2], [3, null], [null, 3], [null, 4], [4, 5], [5, null],
    ]);
    expect(rows.filter(r => r.old).map(r => r.text).join("")).toBe(before);
    expect(rows.filter(r => r.next).map(r => r.text).join("")).toBe(after);
    expect(unifiedRows("끝", "끝\n").map(r => r.sign)).toEqual(["-", "+"]);
  });
  it("주변 문맥을 접어도 모든 변경 구간을 유지한다", () => {
    const middle = "같음\n".repeat(20);
    const rows = unifiedRows("A\n" + middle + "B", "C\n" + middle + "D");
    expect(visibleRows(rows, false)).toHaveLength(24);
    expect(visibleRows(rows, true).map(r => "skip" in r ? r.skip : r.sign).join("")).toBe("-+   14   -+");
  });
  it("제목과 변경된 단어를 표시한다", () => {
    const before = "# 운영\n\n## 환불\n\n신청 기한 7일";
    const html = renderToStaticMarkup(<MarkdownChanges before={before} after={before.replace("7일", "30일")} restoring={false} />);
    expect(html).toContain("운영 › 환불");
    expect(html).toMatch(/<mark[^>]*>7(일)?<\/mark>/);
    expect(html).toMatch(/<mark[^>]*>30(일)?<\/mark>/);
  });
  it("표와 코드 블록을 구분하고 줄바꿈 차이는 무시한다", () => {
    const text = "# 안내\n\n~~~\n# x\n~~~\n\n| 값 |\n|---|\n| x |";
    expect(markdownChanges(text, text.replace(/x/g, "y")).map(c => [c.after?.path, c.before?.kind]))
      .toEqual([["안내", "code"], ["안내", "table"]]);
    expect(markdownChanges(text, text.replace(/\n/g, "\r\n") + "\n")).toEqual([]);
    expect(markdownChanges("", text).every(c => !c.before)).toBe(true);
    expect(markdownChanges(text, "").every(c => !c.after)).toBe(true);
  });
  it("변경 목차에서 이전 문구와 새 문구, 유형, 검토 상태를 함께 검색한다", () => {
    const old = "# 결제\n\n기한 7일\n\n# 안내\n\n전화 접수\n\n# 기타";
    const next = "# 결제\n\n기한 30일\n\n# 안내\n\n# 기타\n\n앱 접수";
    const items = indexChanges(markdownChanges(old, next));
    const checked = new Set([0]);
    expect(filterChanges(items, "수정", "결제 7일 30일", checked, false)).toEqual([items[0]]);
    expect(filterChanges(items, "전체", "기한", checked, true)).toHaveLength(0);
    expect(filterChanges(items, "삭제", "접수", checked, true)[0].title).toBe("안내");
    expect(filterChanges(items, "추가", "접수", checked, true)[0].title).toBe("기타");
  });
  it("버전과 변경 이유를 함께 검색한다", () => {
    const record = { file_name: "안내.md", revision_number: 2, note: "기한 연장", reason: "고객 정책 개정" };
    expect(matchesDocument(record, "v2 개정 기한")).toBe(true);
    expect(matchesDocument(record, "v1 개정")).toBe(false);
    expect(matchesDocument({ ...record, revision_number: 20 }, "v2")).toBe(false);
  });
  it("키워드를 정리하고 태그와 함께 검색하고 배포 변경에 반영한다", () => {
    const meta = labelsFrom({ tag: " 확정 ", terms: "정산, FAQ， faq, " });
    expect(meta.keywords).toEqual(["정산", "FAQ"]);
    const item = { file_name: "규정.md", checksum: "a", usage_mode: "rag" as const, document_meta: meta };
    expect(matchesDocument(item, "확정 faq")).toBe(true);
    expect(matchesDocument(item, "초안 faq")).toBe(false);
    expect(documentChanges([item], [{ ...item, document_meta: {} }])[0]).toContain("태그 없음 → 확정 · 검색 키워드 변경");
  });
});
