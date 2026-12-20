import { documentChanges } from "../DocumentReleaseReview";
import { describe, expect, it } from "vitest";
import type { Agent, AgentVersion, PromptAsset, ToolSummary } from "../../types/domain";
import { buildAgentVersionDiff, resolvePreviousPublishVersion } from "./agentVersionDiff";

describe("agentVersionDiff", () => {
  it("builds a review diff against the previous published version", () => {
    const previous = makeVersion({
      id: "version-1",
      version_number: 1,
      lifecycle_status: "published",
      system_prompt: "Answer in Korean.\nUse policy v1.",
      model_name: "gpt-4o-mini",
      runtime_config_json: {
        agent_identity: {
          name: "정책 질의응답 에이전트",
          short_description: "업무 지식 답변",
          long_description: "이전 설명",
        },
        example_questions: ["담당자가 누구야?"],
      },
      example_questions: ["담당자가 누구야?"],
      prompt_assets: [makeAsset("asset-1", "policy.md", "Policy A\nOld rule")],
      tools: [makeTool("tool-1", "내장 계산기", "python")],
    });
    const review = makeVersion({
      id: "version-2",
      version_number: 2,
      lifecycle_status: "pending_review",
      system_prompt: "Answer in Korean.\nUse policy v2.",
      runtime_config_json: {
        previous_published_version_id: previous.id,
        agent_identity: {
          name: "정책 질의응답 에이전트",
          short_description: "업무 지식과 정책 답변",
          long_description: "새 설명",
        },
        example_questions: ["담당자가 누구야?", "배포 기준은?"],
      },
      example_questions: ["담당자가 누구야?", "배포 기준은?"],
      prompt_assets: [makeAsset("asset-2", "policy.md", "Policy A\nNew rule")],
      tools: [makeTool("tool-1", "내장 계산기", "python"), makeTool("tool-2", "RAG 검색", "rag")],
    });
    const agent = makeAgent([previous, review], previous.id);

    expect(resolvePreviousPublishVersion(agent, review)?.id).toBe(previous.id);
    const diff = buildAgentVersionDiff(agent, review, previous);

    expect(diff.allFiles.length).toBeGreaterThan(diff.files.length);
    expect(diff.allFiles.some((file) => file.status === "unchanged")).toBe(true);
    expect(diff.modifiedCount).toBeGreaterThanOrEqual(4);
    expect(diff.files.map((file) => file.path)).toEqual(
      expect.arrayContaining([
        "agent/profile.json",
        "documents/rag/policy.md",
        "examples/questions.md",
        "prompt/system.md",
        "tools/connected.txt",
      ]),
    );
    expect(diff.files.find((file) => file.path === "documents/rag/policy.md")?.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "removed", text: "Old rule" }),
        expect.objectContaining({ type: "added", text: "New rule" }),
      ]),
    );
  });

  it("marks all version files as added on the first publish", () => {
    const review = makeVersion({
      lifecycle_status: "pending_review",
      system_prompt: "First prompt",
      prompt_assets: [makeAsset("asset-new", "guide.md", "Guide")],
    });
    const diff = buildAgentVersionDiff(makeAgent([review], null), review);

    expect(diff.allFiles.length).toBeGreaterThanOrEqual(diff.files.length);
    expect(diff.unchangedCount).toBe(diff.allFiles.length - diff.files.length);
    expect(diff.previousVersion).toBeUndefined();
    expect(diff.addedCount).toBe(diff.files.length);
    expect(diff.files.map((file) => file.status)).toEqual(diff.files.map(() => "added"));
  });

  it("resolves an older published release against the nearest lower published version", () => {
    const v1 = makeVersion({ id: "version-1", version_number: 1, lifecycle_status: "published" });
    const v2 = makeVersion({ id: "version-2", version_number: 2, lifecycle_status: "published" });
    const v3 = makeVersion({ id: "version-3", version_number: 3, lifecycle_status: "published" });
    const agent = makeAgent([v1, v2, v3], v3.id);

    expect(resolvePreviousPublishVersion(agent, v2)?.id).toBe(v1.id);
  });
});

function makeAgent(versions: AgentVersion[], current_published_version_id: string | null): Agent {
  return {
    id: "agent-1",
    owner_user_id: "user-1",
    name: "정책 질의응답 에이전트",
    short_description: "업무 지식 답변",
    long_description: "긴 설명",
    visibility: "private",
    status: "draft",
    current_published_version_id,
    versions,
  };
}

function makeVersion(overrides: Partial<AgentVersion> = {}): AgentVersion {
  const runtimeConfig = overrides.runtime_config_json ?? {};
  return {
    id: "version-review",
    agent_id: "agent-1",
    version_number: 2,
    lifecycle_status: "draft",
    system_prompt: "Prompt",
    system_prompt_ref_id: null,
    system_prompt_path: "system.md",
    model_provider: "openai",
    model_name: "gpt-4o-mini",
    temperature: 0.2,
    max_output_tokens: 300,
    runtime_config_json: runtimeConfig,
    example_questions: Array.isArray(runtimeConfig.example_questions)
      ? runtimeConfig.example_questions.map(String)
      : ["대표 질문"],
    created_at: "2026-06-01T00:00:00Z",
    updated_at: "2026-06-01T00:00:00Z",
    prompt_assets: [],
    tools: [],
    ...overrides,
  };
}

function makeAsset(id: string, file_name: string, content_text: string): PromptAsset {
  return {
    id,
    file_name,
    file_type: "md",
    source_type: "text",
    usage_mode: "rag",
    content_text,
    content_ref_id: id,
    content_path: `${id}.md`,
    file_size: content_text.length,
    checksum: id,
    sort_order: 0,
    created_at: "2026-06-01T00:00:00Z",
  };
}

function makeTool(id: string, name: string, tool_type: string): ToolSummary {
  return {
    id,
    name,
    description: name,
    tool_type,
    execution_strategy: tool_type === "rag" || tool_type === "grep" ? "host_context" : "sandbox",
    group_name: "기본",
    status: "active",
    version_number: 1,
    timeout_seconds: 3,
    package_names: [],
  };
}

it("reports document changes outside the preview and distinguishes a usage change", () => {
  const before = makeAsset("checksum-a", "policy.md", "첫 1200자");
  const after = makeAsset("checksum-b", "policy.md", "첫 1200자");
  const older = makeVersion({ id: "old", version_number: 1, prompt_assets: [before] });
  const newer = makeVersion({ id: "new", version_number: 2, prompt_assets: [after] });
  const diff = buildAgentVersionDiff(makeAgent([newer, older], older.id), newer, older);
  expect(diff.files.some(f => f.path === "documents/rag/policy.md")).toBe(true);
  expect(documentChanges([after], [before])).toEqual(["policy.md · 원문 수정"]);
  expect(documentChanges([{ ...before, usage_mode: "prompt_context" }], [before])[0]).toContain("문서 검색 → 프롬프트 포함");
  expect(documentChanges([], [before])).toEqual(["삭제 · policy.md"]);
  expect(documentChanges([before], [before])).toEqual([]);
});

it("초안은 현재 배포본과 비교하고 검토본은 요청 당시 기준을 유지한다", () => {
  const base = makeVersion({ id: "base", version_number: 1, lifecycle_status: "published" });
  const live = makeVersion({ id: "live", version_number: 2, lifecycle_status: "published" });
  const draft = makeVersion({ id: "draft", version_number: 3, lifecycle_status: "draft",
    runtime_config_json: { previous_published_version_id: "base" } });
  const agent = makeAgent([draft, live, base], live.id);
  expect(resolvePreviousPublishVersion(agent, draft)?.id).toBe("live");
  expect(resolvePreviousPublishVersion(agent, { ...draft, lifecycle_status: "pending_review" })?.id).toBe("base");
});
