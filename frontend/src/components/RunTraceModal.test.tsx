import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RunTraceModalContent } from "./RunTraceModal";
import type { RunTrace } from "../types/domain";

describe("RunTraceModalContent", () => {
  it("shows called agents, assigned tasks, worker outputs, and tool results", () => {
    const trace: RunTrace = {
      run: {
        id: "run-1",
        status: "completed",
        input_message: "사전 검토 마감일을 다시 확인해줘",
        final_answer: "사전 검토는 화요일까지입니다.",
        execution_mode: "all_selected_multi_agent",
      },
      agents: [
        {
          id: "run-agent-1",
          run_id: "run-1",
          agent_version_id: "version-1",
          selected_by_user: true,
          routed: true,
          execution_order: 0,
          status: "completed",
          snapshot_json: {
            agent_name: "변경 절차 도우미",
            agent_version_number: 2,
          },
        },
      ],
      steps: [
        {
          id: "step-plan",
          run_id: "run-1",
          step_type: "central_planner",
          agent_version_id: null,
          status: "completed",
          input_preview: "",
          output_text: "1. 변경 절차 도우미: 마감일 확인",
          metadata_json: { execution_strategy: "parallel" },
          latency_ms: 0,
          error_code: null,
          error_message: null,
          created_at: "2026-06-01T00:00:00Z",
        },
        {
          id: "step-llm",
          run_id: "run-1",
          step_type: "llm_call",
          agent_version_id: "version-1",
          status: "completed",
          input_preview: "",
          output_text: "model call completed",
          metadata_json: {
            agent_name: "변경 절차 도우미",
            central_task: "휴일을 고려해 사전 검토 마감일을 다시 계산하세요.",
            execution_engine: "langchain_agent",
          },
          latency_ms: 0,
          error_code: null,
          error_message: null,
          created_at: "2026-06-01T00:00:01Z",
        },
        {
          id: "step-tool",
          run_id: "run-1",
          step_type: "tool_execution",
          agent_version_id: "version-1",
          status: "completed",
          input_preview: "",
          output_text: "{\"holiday\":\"수요일\"}",
          metadata_json: { tool_name: "calendar_lookup", tool_type: "script", ok: true },
          latency_ms: 0,
          error_code: null,
          error_message: null,
          created_at: "2026-06-01T00:00:02Z",
        },
        {
          id: "step-worker",
          run_id: "run-1",
          step_type: "worker",
          agent_version_id: "version-1",
          status: "completed",
          input_preview: "",
          output_text: "사전 검토는 화요일까지 완료해야 합니다.",
          metadata_json: {
            agent_name: "변경 절차 도우미",
            execution_engine: "langchain_agent",
          },
          latency_ms: 0,
          error_code: null,
          error_message: null,
          created_at: "2026-06-01T00:00:03Z",
        },
      ],
    };

    const html = renderToStaticMarkup(<RunTraceModalContent trace={trace} />);

    expect(html).toContain("호출된 에이전트");
    expect(html).toContain("변경 절차 도우미");
    expect(html).toContain("휴일을 고려해 사전 검토 마감일을 다시 계산하세요.");
    expect(html).toContain("사전 검토는 화요일까지 완료해야 합니다.");
    expect(html).toContain("툴 호출 1개");
    expect(html).toContain("calendar_lookup");
    expect(html).toContain("변경 절차 도우미 에이전트 결과 복사");
    expect(html).toContain("calendar_lookup 툴 결과 복사");
  });
});
