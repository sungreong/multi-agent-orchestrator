import { AgentStudioTestPanel } from "./AgentStudioTestPanel";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentStudioSettingsPanel } from "./AgentStudioDetailPanel";

describe("AgentStudioSettingsPanel", () => {
  it("separates settings into semantic sub-sections", () => {
    const queryClient = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <AgentStudioSettingsPanel
          canManage
          canSubmit
          hasManagedModelProfile
          mode="user"
          saveTitle="초안 저장"
          name="정책 질의응답 에이전트"
          description="업무 지식을 바탕으로 답변합니다."
          prompt="역할과 답변 기준을 충분히 적은 에이전트 지시문입니다."
          questions={["정책 담당자는 누구야?"]}
          modelProvider="fake"
          modelName="fake-deterministic"
          temperature={0.2}
          maxOutputTokens={800}
          onNameChange={() => undefined}
          onDescriptionChange={() => undefined}
          onPromptChange={() => undefined}
          onQuestionsChange={() => undefined}
          onModelProviderChange={() => undefined}
          onModelNameChange={() => undefined}
          onTemperatureChange={() => undefined}
          onMaxTokensChange={() => undefined}
          onSave={async () => undefined}
        />
      </QueryClientProvider>,
    );

    expect(html).toContain('aria-label="설정 세부 섹션"');
    expect(html).toContain("기본");
    expect(html).toContain("지시문");
    expect(html).toContain("대표 질문");
    expect(html).toContain("모델");
    expect(html).toContain("초안 저장");
    expect(html).toContain("여러 에이전트 중 적합한 대상을 고를 때 활용합니다");
    expect(html).toContain("textarea");
  });
});

describe("Studio first test", () => {
  function render(toolNames: string[]) {
    return renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <AgentStudioTestPanel simple canTest input="요약해 줘" result={null} error="" testing={false}
          provider="fake" modelName="fake-deterministic" promptAssetCount={0} toolCount={toolNames.length}
          toolNames={toolNames} history={[]} activeLogId={null} onInputChange={() => undefined}
          onRun={() => undefined} onSelectHistory={() => undefined} onClearHistory={() => undefined} />
      </QueryClientProvider>,
    );
  }

  it("shows the first question without internal model or empty log details", () => {
    const html = render([]);
    expect(html).toContain("문서 0개 · 도구 0개");
    expect(html).toContain("요약해 줘");
    expect(html).toContain("테스트 실행");
    expect(html).not.toContain("fake-deterministic");
    expect(html).not.toContain("실험 로그");
    expect(html).not.toContain("다음 도구도 실행");
  });

  it("names the tools before execution", () => {
    const html = render(["문서 검색", "본문 검색"]);
    expect(html).toContain("도구 2개");
    expect(html).toContain("문서 검색, 본문 검색");
  });
});
