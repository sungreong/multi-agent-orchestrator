import { describe, expect, it } from "vitest";
import type { Agent, AgentVersion } from "../types/domain";
import { toMyAgentCard } from "./agentCardUtils";

describe("toMyAgentCard", () => {
  it("keeps an owner's draft visible when the Hub version is disabled", () => {
    const draft = makeVersion({ id: "draft-version", lifecycle_status: "draft", version_number: 1 });
    const published = makeVersion({ id: "published-version", lifecycle_status: "published", version_number: 2 });
    const card = toMyAgentCard(
      makeAgent({
        status: "disabled",
        visibility: "official",
        current_published_version_id: published.id,
        versions: [published, draft],
      }),
    );

    expect(card?.version_id).toBe(draft.id);
    expect(card?.lifecycle_status).toBe("draft");
    expect(card?.source).toBe("mine");
  });

  it("does not expose a disabled published Hub version as personal work", () => {
    const published = makeVersion({ id: "published-version", lifecycle_status: "published", version_number: 1 });

    expect(
      toMyAgentCard(
        makeAgent({
          status: "disabled",
          visibility: "official",
          current_published_version_id: published.id,
          versions: [published],
        }),
      ),
    ).toBeNull();
  });
});

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: "agent-id",
    owner_user_id: "owner-id",
    name: "정책 질의응답 에이전트",
    short_description: "업무 지식을 바탕으로 답변합니다.",
    long_description: "업무 지식을 바탕으로 답변합니다.",
    visibility: "private",
    status: "draft",
    current_published_version_id: null,
    versions: [],
    ...overrides,
  };
}

function makeVersion(overrides: Partial<AgentVersion> = {}): AgentVersion {
  return {
    id: "version-id",
    agent_id: "agent-id",
    version_number: 1,
    lifecycle_status: "draft",
    system_prompt: "You answer.",
    system_prompt_ref_id: null,
    system_prompt_path: "",
    model_provider: "openai",
    model_name: "gpt-4o-mini",
    temperature: 0.2,
    max_output_tokens: 300,
    runtime_config_json: {},
    example_questions: [],
    prompt_assets: [],
    tools: [],
    ...overrides,
  };
}
