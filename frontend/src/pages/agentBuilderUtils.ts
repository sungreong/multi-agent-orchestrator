import type { Agent, AgentVersion } from "../types/domain";

export function getDraftVersion(agent: Agent) {
  return [...agent.versions]
    .filter((version) => version.lifecycle_status === "draft")
    .sort((left, right) => right.version_number - left.version_number)[0];
}

export function getPublishedVersion(agent: Agent) {
  return (
    agent.versions.find((version) => version.id === agent.current_published_version_id)
    ?? agent.versions.find((version) => version.lifecycle_status === "published")
  );
}

export function getLatestVersion(agent: Agent) {
  return [...agent.versions].sort((left, right) => right.version_number - left.version_number)[0];
}

export function isInactiveAgent(agent: Agent) {
  return agent.status === "disabled" || agent.status === "archived";
}

export function versionMeta(version?: AgentVersion) {
  if (!version) return "버전 없음";
  const modelName = displayModelName(version.model_name);
  return [
    `v${version.version_number}`,
    formatVersionStatus(version.lifecycle_status),
    modelName,
    `문서 ${version.prompt_assets.length}`,
    `툴 ${version.tools.length}`,
    `예시 ${version.example_questions.length}`,
  ].filter(Boolean).join(" · ");
}

export function displayModelName(modelName: string) {
  return modelName.startsWith("fake") ? "" : modelName;
}

export function publishButtonTitle(
  selected: Agent | null | undefined,
  isDraftView: boolean,
  hasPendingReview: boolean,
  hasExampleQuestions = true,
) {
  if (!selected) return "에이전트를 선택하세요.";
  if (hasPendingReview) return "검토 중인 배포 요청을 취소합니다.";
  if (!isDraftView) return "초안 항목에서 배포 요청할 수 있습니다.";
  if (!hasExampleQuestions) return "대표 예시 질문을 최소 1개 등록하세요.";
  return "배포 검토를 요청합니다.";
}

export function formatAgentStatus(statusValue: string) {
  if (statusValue === "draft") return "초안";
  if (statusValue === "published") return "게시됨";
  if (statusValue === "disabled") return "Hub 중지";
  if (statusValue === "archived") return "보관됨";
  return statusValue;
}

export function formatVersionStatus(statusValue: string) {
  if (statusValue === "draft") return "초안";
  if (statusValue === "draft_snapshot") return "저장 이력";
  if (statusValue === "pending_review") return "검토 중";
  if (statusValue === "published") return "게시됨";
  if (statusValue === "disabled") return "게시 중지됨";
  if (statusValue === "rejected") return "반려됨";
  return statusValue || "버전 없음";
}
