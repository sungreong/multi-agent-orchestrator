import { expect, it } from "vitest";
import { requestTemplate } from "./DevelopmentRequest";

const context = { name: "업무 안내", version: { id: "v", version_number: 3, tools: [] } };

it("구성 및 테스트 상태를 포함하고 테스트 원문을 제외한다", () => {
  const text = requestTemplate({ ...context, log: {
    id: "log", startedAt: "2026-12-20", durationMs: 123, status: "error",
    input: "비공개 질문", output: "비공개 응답", error: "비공개 오류",
    modelLabel: "", promptAssetCount: 1, toolCount: 0,
  } });
  expect(text).toContain("업무 안내 v3");
  expect(text).toContain("실행 오류 · 123ms");
  expect(text).not.toContain("비공개");
});

it("테스트 이력이 없으면 실행 여부를 명시한다", () => {
  expect(requestTemplate(context)).toContain("테스트 기록이 없습니다");
});
