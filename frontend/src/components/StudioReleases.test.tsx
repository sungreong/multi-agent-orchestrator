import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Agent } from "../types/domain";
import { StudioReleases } from "./StudioReleases";
import { ReleaseModels } from "./admin/ReleaseModels";
import { useAuthStore } from "../stores/authStore";

function agent(id: string, lifecycle_status: string) {
  return { id, name: id, status: "published", current_published_version_id: id,
    versions: [{ id, lifecycle_status, version_number: 2, model_provider: "fake", model_name: "old",
      prompt_assets: [], example_questions: ["sample"] }] } as unknown as Agent;
}

it("본인 검토 의견과 저장된 초안만 표시한다", () => {
  const client = new QueryClient();
  const drafts = [agent("saved", "draft"), agent("dirty", "draft"), agent("pending", "pending_review")];
  client.setQueryData(["publish-requests", "mine", useAuthStore.getState().user?.id], [
    { id: "r", agent_id: "pending", status: "rejected", review_comment: "문서 확인 요청", created_at: "2026-12-20" },
  ]);
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>
    <StudioReleases agents={drafts} drafts={drafts} dirtyId="dirty" />
  </QueryClientProvider>);
  expect(html).toContain("문서 확인 요청");
  expect(html).toContain("saved v2");
  expect(html).not.toContain("dirty");
  expect(html.match(/type="checkbox"/g)).toHaveLength(1);
});

it("전역 모델과 고정 모델을 구분하고 중단된 고정을 표시한다", () => {
  const client = new QueryClient();
  client.setQueryData(["model-profiles"], ["old", "new"].map(id => ({
    id, model_name: id, provider: "fake", model_type: "chat", status: "active", is_active: id === "new",
  })));
  client.setQueryData(["release-models"], {
    fixed: { profile_id: "old", model_name: "old", provider: "fake", revision: "1" },
    blocked: { profile_id: "missing", model_name: "retired", revision: "2" },
  });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>
    <ReleaseModels agents={["fixed", "default", "blocked"].map(id => agent(id, "published"))} />
  </QueryClientProvider>);
  expect(html).toContain("불일치 2 / 3건");
  expect(html).toContain("사용 불가 · retired");
});
