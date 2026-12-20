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
        isSingleAgent={false}
        onOpenAgentPicker={() => undefined}
        onOpenHub={() => undefined}
        onOpenStudio={() => undefined}
        onUseExample={() => undefined}
      />,
    );

    expect(html).toContain("질문을 먼저 쓰거나");
    expect(html).toContain("에이전트 선택");
    expect(html).toContain("Hub에서 찾기");
    expect(html).not.toContain("예시 질문 넣기");
    expect(html).toContain("Studio에서 만들기");
  });

  it("shows selected multi-agent test context", () => {
    const html = renderToStaticMarkup(
      <ChatQuickStart
        selected={[agent, { ...agent, agent_id: "agent-2", version_id: "version-2", name: "계산 검산" }]}
        isSingleAgent={false}
        onOpenAgentPicker={() => undefined}
        onUseExample={() => undefined}
      />,
    );

    expect(html).toContain("무엇을 물어볼까요?");
    expect(html).toContain("2개 에이전트의 답변을 종합합니다.");
    expect(html).not.toContain("선택 변경");
    expect(html).toContain("예시 질문 넣기");
  });

  it("shows the chosen mode without promising synthesis in compare mode", () => {
    const html = renderToStaticMarkup(
      <ChatQuickStart selected={[agent, { ...agent, version_id: "other" }]} isSingleAgent={false}
        modeLabel="비교 · 개별 답변 유지" onUseExample={() => undefined} onOpenAgentPicker={() => undefined} />,
    );
    expect(html).toContain("2개 선택 · 비교 · 개별 답변 유지");
    expect(html).not.toContain("답변을 종합합니다");
  });

  it("only offers accessible shortcuts and protects an existing question", () => {
    const props = { onUseExample: () => undefined, onOpenAgentPicker: () => undefined, hasInput: true };
    const html = renderToStaticMarkup(<ChatQuickStart {...props} selected={[]} available={[agent]}
      favorites={["removed", agent.version_id]} onChoose={() => undefined} isSingleAgent={false} />);
    expect(html).toContain("정책 Q&amp;A");
    expect(html).not.toContain("removed");
    const chosen = renderToStaticMarkup(<ChatQuickStart {...props} selected={[agent]} isSingleAgent />);
    expect(chosen).not.toContain("예시 질문 넣기");
  });
});
