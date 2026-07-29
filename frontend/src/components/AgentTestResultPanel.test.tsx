import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentTestResultPanel } from "./AgentTestResultPanel";
import { AgentTestHistoryModal } from "./AgentStudioTestPanel";

describe("AgentTestResultPanel", () => {
  it("renders the tool execution flow and model evidence", () => {
    const html = renderToStaticMarkup(
      <AgentTestResultPanel
        result={{
          output: "최종 답변입니다.",
          compiled_prompt_preview: "prompt preview",
          model_config: {
            model_provider: "fake",
            model_name: "fake-deterministic",
          },
          prompt_asset_count: 1,
          tool_count: 1,
          used_real_model: false,
          tool_results: [
            {
              tool_id: "tool-1",
              tool_name: "계산 검산 도구",
              tool_type: "script",
              input: { input: "3+4" },
              ok: true,
              result: { expression: "3+4", result: 7 },
              elapsed_ms: 4,
            },
          ],
        }}
      />,
    );

    expect(html).toContain("툴 실행 흐름");
    expect(html).toContain("계산 검산 도구");
    expect(html).toContain("3+4");
    expect(html).toContain("모델에 전달된 툴 근거");
    expect(html).toContain("최종 응답");
    expect(html).toContain("실행 프롬프트 미리보기");
  });

  it("renders test history in a large modal layout", () => {
    const html = renderToStaticMarkup(
      <AgentTestHistoryModal
        history={[
          {
            id: "log-1",
            input: "휴가 정책을 확인하려면?",
            status: "success",
            output: "휴가 종류와 기간을 확인하세요.",
            error: "",
            startedAt: "2026-06-01T02:00:00Z",
            durationMs: 4714,
            modelLabel: "openai · gpt-4o-mini",
            promptAssetCount: 1,
            toolCount: 3,
            usedRealModel: true,
            result: {
              output: "휴가 종류와 기간을 확인하세요.",
              model_config: { model_provider: "openai", model_name: "gpt-4o-mini" },
              prompt_asset_count: 1,
              tool_count: 3,
              used_real_model: true,
              tool_results: [],
            },
          },
        ]}
        activeLogId="log-1"
        successCount={1}
        errorCount={0}
        onSelectHistory={() => undefined}
        onClearHistory={() => undefined}
        onClose={() => undefined}
      />,
    );

    expect(html).toContain("테스트 이력 상세");
    expect(html).toContain("실행 이력");
    expect(html).toContain("휴가 정책을 확인하려면?");
    expect(html).toContain("최종 응답");
  });
});
