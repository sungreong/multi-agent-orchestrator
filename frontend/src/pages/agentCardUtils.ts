import type { Agent, AgentCard, AgentVersion } from "../types/domain";
import {
  displayModelName,
  formatVersionStatus,
  getDraftVersion,
  getLatestVersion,
  getPublishedVersion,
} from "./agentBuilderUtils";

const OWNER_RUNNABLE_VERSION_STATUSES = new Set(["draft", "published"]);

export function toHubAgentCard(agent: AgentCard): AgentCard {
  return {
    ...agent,
    source: "hub",
    lifecycle_status: agent.lifecycle_status ?? "published",
    visibility: agent.visibility ?? "official",
    status: agent.status ?? "published",
  };
}

export function toMyAgentCard(agent: Agent): AgentCard | null {
  if (agent.status === "archived") return null;
  const version = getDraftVersion(agent)
    ?? (agent.status === "published" ? getPublishedVersion(agent) : undefined)
    ?? getLatestRunnableVersion(agent);
  if (!version || !isOwnerRunnableVersion(agent, version)) return null;
  return {
    agent_id: agent.id,
    version_id: version.id,
    name: agent.name,
    short_description: agent.short_description,
    long_description: agent.long_description,
    creator_department: null,
    version_number: version.version_number,
    model_name: version.model_name,
    usage_count: 0,
    published_at: null,
    source: "mine",
    lifecycle_status: version.lifecycle_status,
    visibility: agent.visibility,
    status: agent.status,
  };
}

export function agentCardMeta(agent: AgentCard) {
  const modelName = displayModelName(agent.model_name);
  const versionLabel = `v${agent.version_number}`;
  if (agent.source === "mine") {
    return [formatVersionStatus(agent.lifecycle_status ?? ""), versionLabel, modelName].filter(Boolean).join(" · ");
  }
  return modelName ? `${versionLabel} · ${modelName}` : versionLabel;
}

export function agentSelectionLabel(agent: AgentCard) {
  if (agent.source !== "mine") return agent.name;
  const status = formatVersionStatus(agent.lifecycle_status ?? "");
  return status ? `${agent.name} · ${status}` : agent.name;
}

export function agentSearchValues(agent: AgentCard) {
  return [
    agent.name,
    agent.short_description,
    agent.long_description,
    displayModelName(agent.model_name),
    formatVersionStatus(agent.lifecycle_status ?? ""),
    agent.source === "mine" ? "내 작업 초안" : "공통 Hub 공식",
  ];
}

function getLatestRunnableVersion(agent: Agent) {
  const latest = getLatestVersion(agent);
  return latest && isOwnerRunnableVersion(agent, latest) ? latest : undefined;
}

function isOwnerRunnableVersion(agent: Agent, version: AgentVersion) {
  if (!OWNER_RUNNABLE_VERSION_STATUSES.has(version.lifecycle_status)) return false;
  if (version.lifecycle_status === "draft") return agent.status !== "archived";
  return agent.status === "published";
}
