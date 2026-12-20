import { describe, expect, it } from "vitest";
import {
  classifyVerdict,
  errorOutcome,
  evaluateCase,
  newCase,
  parseSuite,
  runPool,
  splitList,
} from "./agentRegressionLogic";

describe("agentRegressionLogic", () => {
  it("기대 문구를 대소문자 무시로 검사한다", () => {
    const outcome = evaluateCase(newCase({ expectedPhrases: ["환불", "ABC"] }), { output: "환불 규정 abc" }, false);
    expect(outcome.status).toBe("pass");
    expect(evaluateCase(newCase({ expectedPhrases: ["배송"] }), { output: "환불" }, false).status).toBe("fail");
  });

  it("도구 실행을 허용하지 않으면 도구/출처 검사를 건너뛴다", () => {
    const testCase = newCase({ expectedTools: ["search"], expectedCitations: ["문서1"] });
    expect(evaluateCase(testCase, { output: "" }, false).checks).toHaveLength(0);
    const outcome = evaluateCase(
      testCase,
      { output: "근거: 문서1", tool_results: [{ tool_name: "search", ok: true }] },
      true,
    );
    expect(outcome.status).toBe("pass");
    expect(evaluateCase(testCase, { output: "", tool_results: [{ tool_name: "search", ok: false }] }, true).status).toBe("fail");
  });

  it("초안/배포 결과로 회귀를 판정한다", () => {
    const pass = evaluateCase(newCase(), { output: "ok" }, false);
    const fail = evaluateCase(newCase({ expectedPhrases: ["x"] }), { output: "ok" }, false);
    expect(classifyVerdict(fail, pass)).toBe("regression");
    expect(classifyVerdict(pass, fail)).toBe("improved");
    expect(classifyVerdict(pass, pass)).toBe("same_pass");
    expect(classifyVerdict(errorOutcome("e"), errorOutcome("e"))).toBe("same_fail");
    expect(classifyVerdict(pass, undefined)).toBe("incomplete");
  });

  it("저장 데이터를 안전하게 파싱한다", () => {
    expect(parseSuite("{bad").cases).toEqual([]);
    const suite = parseSuite(JSON.stringify({ allowTools: true, cases: [{ id: "a", input: "q", expectedPhrases: ["x", 1] }] }));
    expect(suite.allowTools).toBe(true);
    expect(suite.cases[0].expectedPhrases).toEqual(["x"]);
    expect(splitList("a, b\n\n c")).toEqual(["a", "b", "c"]);
  });

  it("동시 실행 수를 제한하고 중단하면 새 작업을 시작하지 않는다", async () => {
    let active = 0;
    let peak = 0;
    const started: number[] = [];
    const controller = new AbortController();
    await runPool([1, 2, 3, 4, 5, 6], 2, async (item) => {
      started.push(item);
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      if (item === 2) controller.abort();
    }, controller.signal);
    expect(peak).toBeLessThanOrEqual(2);
    expect(started.length).toBeLessThan(6);
  });
});
