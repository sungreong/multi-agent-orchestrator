import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunTracePanel } from "./RunTracePanel";
import type { RunTrace } from "../types/domain";

describe("RunTracePanel", () => {
  it("shows intermediate step output and metadata in the trace", () => {
    const trace: RunTrace = {
      run: {
        id: "run-1",
        status: "completed",
        input_message: "이유도 알려줘",
        final_answer: "1+2 = 3인 이유는 산술 연산 결과가 3이기 때문입니다.",
        execution_mode: "all_selected_multi_agent",
      },
      agents: [],
      steps: [
        {
          id: "step-1",
          run_id: "run-1",
          step_type: "worker",
          agent_version_id: "version-1",
          status: "completed",
          input_preview: "",
          output_text: "raw worker output",
          metadata_json: { central_task: "internal task" },
          latency_ms: 0,
          error_code: null,
          error_message: null,
          created_at: "2026-05-30T00:00:00Z",
        },
        {
          id: "step-2",
          run_id: "run-1",
          step_type: "synthesizer",
          agent_version_id: null,
          status: "completed",
          input_preview: "",
          output_text: "final answer",
          metadata_json: {},
          latency_ms: 0,
          error_code: null,
          error_message: null,
          created_at: "2026-05-30T00:00:01Z",
        },
      ],
    };

    const html = renderToStaticMarkup(<RunTracePanel trace={trace} />);

    expect(html).not.toContain("중간 과정 잠김");
    expect(html).toContain("raw worker output");
    expect(html).toContain("internal task");
    expect(html).toContain("메타데이터");
    expect(html).toContain("final answer");
  });

  it("shows live tool input and output previews", () => {
    const html = renderToStaticMarkup(
      <RunTracePanel
        trace={null}
        liveEvents={[
          {
            event: "tool.started",
            seq: 2,
            tool_name: "calculator",
            input_preview: "{\"expression\":\"10*15 + 1111\"}",
          },
          {
            event: "tool.completed",
            seq: 3,
            tool_name: "calculator",
            ok: true,
            elapsed_ms: 18,
            output_preview: "{\"result\":1261}",
          },
          {
            event: "guardrail.checked",
            seq: 4,
          },
        ]}
      />,
    );

    expect(html).toContain("calculator 완료 · 18ms");
    expect(html).toContain("가드레일 검사");
    expect(html).not.toContain("guardrail.checked");
    expect(html).toContain("입력");
    expect(html).toContain("결과");
    expect(html).toContain("{&quot;result&quot;:1261}");
  });

  it("shows live agent draft text instead of locked draft placeholders", () => {
    const html = renderToStaticMarkup(
      <RunTracePanel
        trace={null}
        agentDrafts={{
          "version-1": "초안 응답 내용입니다.",
        }}
      />,
    );

    expect(html).toContain("초안 응답 내용입니다.");
    expect(html).not.toContain("초안 잠김");
  });
});
