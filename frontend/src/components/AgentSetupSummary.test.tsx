import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentModeToggle, AgentSetupGuide, ModelSummaryCard } from "./AgentRegistrationMode";
import { AgentSetupSummary } from "./AgentSetupSummary";
import { AgentStarterTemplates } from "./AgentStarterTemplates";

describe("AgentSetupSummary", () => {
  it("renders required progress and optional setup states", () => {
    const html = renderToStaticMarkup(
      <AgentSetupSummary
        title="초안 준비 상태"
        items={[
          { id: "basic", label: "이름과 설명", detail: "업무 Q&A", status: "done" },
          { id: "prompt", label: "지시문", detail: "조금 더 구체화하세요.", status: "todo" },
          { id: "tools", label: "Tools", detail: "선택 사항", status: "info", optional: true },
        ]}
      />,
    );

    expect(html).toContain("초안 준비 상태");
    expect(html).toContain("1/2");
    expect(html).toContain("이름과 설명");
    expect(html).toContain("Tools");
    expect(html).toContain("선택");
  });

  it("can start collapsed to keep draft detail content higher", () => {
    const html = renderToStaticMarkup(
      <AgentSetupSummary
        title="초안 구성 요약"
        collapsible
        defaultExpanded={false}
        items={[
          { id: "basic", label: "이름과 설명", detail: "업무 Q&A", status: "done" },
          { id: "prompt", label: "지시문", detail: "조금 더 구체화하세요.", status: "todo" },
        ]}
      />,
    );

    expect(html).toContain("초안 구성 요약");
    expect(html).toContain("1/2");
    expect(html).toContain("자세히");
    expect(html).not.toContain("이름과 설명");
  });

  it("renders starter templates as selectable creation shortcuts", () => {
    const html = renderToStaticMarkup(
      <AgentStarterTemplates selectedTemplateId="document-rag" onSelect={() => undefined} />,
    );

    expect(html).toContain("시작 템플릿");
    expect(html).toContain("업무 Q&amp;A");
    expect(html).toContain("문서 검색");
    expect(html).toContain("계산 검산");
  });

  it("renders user and developer registration mode surfaces", () => {
    const html = renderToStaticMarkup(
      <>
        <AgentModeToggle mode="user" onChange={() => undefined} />
        <AgentSetupGuide mode="developer" />
        <ModelSummaryCard provider="openai" modelName="gpt-4o-mini" temperature={0.2} maxTokens={300} />
      </>,
    );

    expect(html).toContain("심플 작성");
    expect(html).toContain("심화 설계");
    expect(html).toContain("심화 설계 흐름");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("운영 모델");
    expect(html).toContain("gpt-4o-mini");
  });
});
