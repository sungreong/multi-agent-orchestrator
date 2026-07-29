import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentExampleQuestionsPanel } from "./AgentExampleQuestionsPanel";

describe("AgentExampleQuestionsPanel", () => {
  it("keeps blank draft slots visible while counting only filled questions", () => {
    const queryClient = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <AgentExampleQuestionsPanel
          questions={["운영기획팀 정책 담당자가 누구야?", ""]}
          onChange={() => undefined}
        />
      </QueryClientProvider>,
    );

    expect(html).toContain("예시 질문 1");
    expect(html).toContain("예시 질문 2");
    expect(html).toContain("1/3");
  });
});
