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
    expect(html).toContain("멀티에이전트 플래너가 어떤 에이전트를 호출할지 판단할 때 우선 참고합니다");
    expect(html).toContain("textarea");
  });
});
