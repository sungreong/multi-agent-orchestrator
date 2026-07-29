import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentCard } from "../types/domain";
import { ChatQuickStart } from "./ChatQuickStart";

const agent: AgentCard = {
  agent_id: "agent-1",
  version_id: "version-1",
  name: "정책 Q&A",
  short_description: "정책 답변",
  long_description: "정책 문서를 기반으로 답합니다.",
  version_number: 1,
  model_name: "fake-deterministic",
  usage_count: 0,
};

describe("ChatQuickStart", () => {
  it("shows the simple test path before an agent is selected", () => {
    const html = renderToStaticMarkup(
      <ChatQuickStart
        selected={[]}
        maxSelectedAgents={3}
        isSingleAgent={false}
        onOpenAgentPicker={() => undefined}
        onOpenHub={() => undefined}
        onOpenStudio={() => undefined}
        onUseExample={() => undefined}
      />,
    );

    expect(html).toContain("먼저 실행할 Agent를 선택하세요");
    expect(html).toContain("빠른 테스트");
    expect(html).toContain("Agent 선택");
    expect(html).toContain("질문 입력");
    expect(html).toContain("답변과 Trace 확인");
    expect(html).toContain("심화 설계");
    expect(html).toContain("Studio에서 만들기");
  });

  it("shows selected multi-agent test context", () => {
    const html = renderToStaticMarkup(
      <ChatQuickStart
        selected={[agent, { ...agent, agent_id: "agent-2", version_id: "version-2", name: "계산 검산" }]}
        maxSelectedAgents={3}
        isSingleAgent={false}
        onOpenAgentPicker={() => undefined}
        onUseExample={() => undefined}
      />,
    );

    expect(html).toContain("간단히 입력해서 테스트하세요");
    expect(html).toContain("2개 Agent가 함께 답하고 Trace에서 역할별 출력을 확인합니다.");
    expect(html).toContain("2/3");
    expect(html).toContain("Agent 추가");
  });
});
