import { apiFetch } from "../api/client";
import type { AgentCard } from "../types/domain";

export type SharedComboItem = {
  agent_id: string | null;
  version_id: string | null;
  name: string | null;
  version_number: number | null;
  status: "available" | "updated" | "unavailable";
  note: string;
};

export type SharedComboRecipient = {
  user_id: string;
  email: string;
  display_name: string;
  status: string;
};

export type SharedCombo = {
  id: string;
  name: string;
  scope: "personal" | "team";
  is_owner: boolean;
  owner_display_name: string;
  items: SharedComboItem[];
  available_count: number;
  recipients: SharedComboRecipient[];
  shared_with_department: string | null;
  created_at: string;
  updated_at: string;
};

export type SharedComboShareInput = {
  recipient_emails: string[];
  share_department: boolean;
};

const BASE = "/api/shared-combos";

export const listSharedCombos = () => apiFetch<SharedCombo[]>(BASE);

export const createSharedCombo = (name: string, versionIds: string[], share?: SharedComboShareInput) =>
  apiFetch<SharedCombo>(BASE, {
    method: "POST",
    body: JSON.stringify({ name, version_ids: versionIds, share: share ?? null }),
  });

export const updateSharedComboShare = (id: string, share: SharedComboShareInput) =>
  apiFetch<SharedCombo>(`${BASE}/${encodeURIComponent(id)}/share`, {
    method: "PUT",
    body: JSON.stringify(share),
  });

export const deleteSharedCombo = (id: string) =>
  apiFetch<{ ok: boolean }>(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });

export const leaveSharedCombo = (id: string) =>
  apiFetch<{ ok: boolean }>(`${BASE}/${encodeURIComponent(id)}/membership`, { method: "DELETE" });

/** 쉼표·공백·줄바꿈으로 구분된 이메일 입력을 중복 없이 분리한다. */
export function parseEmails(raw: string): string[] {
  return [...new Set(raw.split(/[\s,;]+/).map((value) => value.trim().toLowerCase()).filter(Boolean))];
}

export function isLikelyEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/** 서버 조합을 접근 가능한 카드로 복원한다. 사용 불가 항목은 missing 으로 센다. */
export function resolveSharedComboAgents(combo: SharedCombo, accessible: AgentCard[], maxAgents: number) {
  const byVersion = new Map(accessible.map((agent) => [agent.version_id, agent]));
  const agents = combo.items
    .filter((item) => item.status !== "unavailable" && item.version_id)
    .map((item) => byVersion.get(item.version_id as string))
    .filter((agent): agent is AgentCard => Boolean(agent));
  return { agents: agents.slice(0, maxAgents), missing: combo.items.length - agents.length };
}

export function sharedComboSummary(combo: SharedCombo) {
  const updated = combo.items.filter((item) => item.status === "updated").length;
  const unavailable = combo.items.filter((item) => item.status === "unavailable").length;
  const parts = [`${combo.items.length}개`];
  if (updated) parts.push(`업데이트 ${updated}`);
  if (unavailable) parts.push(`사용 불가 ${unavailable}`);
  return parts.join(" · ");
}

export function sharedTargetLabel(combo: SharedCombo) {
  if (!combo.is_owner) return `${combo.owner_display_name || "다른 사용자"}님이 공유`;
  const parts: string[] = [];
  if (combo.shared_with_department) parts.push("부서 전체");
  if (combo.recipients.length) parts.push(`${combo.recipients.length}명`);
  return parts.length ? `공유 중: ${parts.join(" + ")}` : "나만 보기";
}
