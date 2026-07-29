import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentList, ReviewList, type ReviewItem } from "./AgentStudioLists";
import type { Agent, AgentVersion } from "../types/domain";

describe("AgentStudioLists", () => {
  it("renders bounded list controls for agent sections", () => {
    const agents = Array.from({ length: 9 }, (_, index) => makeAgent(index + 1, "draft"));

    const html = renderToStaticMarkup(
      <AgentList
        agents={agents}
        selectedAgentId={null}
        selectedVersionId={null}
        emptyText="작성 중인 초안이 없습니다."
        versionForAgent={(agent) => agent.versions[0]}
        badge={() => "초안"}
        onSelect={() => undefined}
      />,
    );

    expect(html).toContain("에이전트 9개");
    expect(html).toContain("간결 보기");
    expect(html).toContain("에이전트 1-8 / 9");
    expect(html).toContain("페이지당");
  });

  it("renders the same controls for review sections", () => {
    const items: ReviewItem[] = Array.from({ length: 9 }, (_, index) => {
      const agent = makeAgent(index + 1, "pending_review");
      return { agent, version: agent.versions[0] };
    });

    const html = renderToStaticMarkup(
      <ReviewList
        items={items}
        selectedAgentId={null}
        selectedVersionId={null}
        onSelect={() => undefined}
      />,
    );

    expect(html).toContain("검토 항목 9개");
    expect(html).toContain("간결 보기");
    expect(html).toContain("검토 항목 1-8 / 9");
  });
});

function makeAgent(index: number, lifecycleStatus: string): Agent {
  const agentId = `agent-${index}`;
  return {
    id: agentId,
    owner_user_id: "user-1",
    name: `Agent ${index}`,
    short_description: `Description ${index}`,
    long_description: `Long description ${index}`,
    visibility: "private",
    status: lifecycleStatus === "draft" ? "draft" : "published",
    current_published_version_id: lifecycleStatus === "published" ? `version-${index}` : null,
    versions: [makeVersion(index, agentId, lifecycleStatus)],
  };
}

function makeVersion(index: number, agentId: string, lifecycleStatus: string): AgentVersion {
  return {
    id: `version-${index}`,
    agent_id: agentId,
    version_number: index,
    lifecycle_status: lifecycleStatus,
    system_prompt: "You are a helpful agent.",
    system_prompt_path: "",
    model_provider: "fake",
    model_name: "fake-deterministic",
    temperature: 0.2,
    max_output_tokens: 800,
    runtime_config_json: {},
    example_questions: [],
    prompt_assets: [],
    tools: [],
  };
}
