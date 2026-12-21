import type { AgentCard } from "../types/domain";

export type SavedCombo = {
  id: string;
  name: string;
  versionIds: string[];
  createdAt: number;
};

export const MAX_SAVED_COMBOS = 8;
export const MAX_COMBO_NAME_LENGTH = 30;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function comboStorageKey(userId: string) {
  return `agent-hub-combos:v1:${userId}`;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function sanitizeCombos(value: unknown, maxAgents: number): SavedCombo[] {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set<string>();
  const result: SavedCombo[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { id, name, versionIds, createdAt } = item as Record<string, unknown>;
    if (typeof id !== "string" || !id || seenIds.has(id)) continue;
    if (typeof name !== "string" || !name.trim()) continue;
    if (!Array.isArray(versionIds)) continue;
    const ids = [...new Set(versionIds.filter((v): v is string => typeof v === "string" && v.length > 0))].slice(
      0,
      Math.max(1, maxAgents),
    );
    if (!ids.length) continue;
    seenIds.add(id);
    result.push({
      id,
      name: name.trim().slice(0, MAX_COMBO_NAME_LENGTH),
      versionIds: ids,
      createdAt: typeof createdAt === "number" ? createdAt : 0,
    });
    if (result.length >= MAX_SAVED_COMBOS) break;
  }
  return result;
}

export function loadCombos(userId: string | undefined, maxAgents: number, storage: StorageLike | null = defaultStorage()) {
  if (!userId || !storage) return [];
  try {
    const raw = storage.getItem(comboStorageKey(userId));
    return raw ? sanitizeCombos(JSON.parse(raw), maxAgents) : [];
  } catch {
    return [];
  }
}

export function persistCombos(userId: string | undefined, combos: SavedCombo[], storage: StorageLike | null = defaultStorage()) {
  if (!userId || !storage) return false;
  try {
    storage.setItem(comboStorageKey(userId), JSON.stringify(combos));
    return true;
  } catch {
    return false;
  }
}

/** 접근 가능한 카드만, 저장 순서대로, 최대 선택 수까지 복원한다. */
export function resolveComboAgents(combo: SavedCombo, accessible: AgentCard[], maxAgents: number) {
  const byVersion = new Map(accessible.map((agent) => [agent.version_id, agent]));
  const agents = combo.versionIds.map((id) => byVersion.get(id)).filter((agent): agent is AgentCard => Boolean(agent));
  return {
    agents: agents.slice(0, maxAgents),
    missing: combo.versionIds.length - agents.length,
  };
}

export function addCombo(
  combos: SavedCombo[],
  name: string,
  selected: AgentCard[],
  now = Date.now(),
): { combos: SavedCombo[]; error?: string } {
  const trimmed = name.trim().slice(0, MAX_COMBO_NAME_LENGTH);
  if (!trimmed) return { combos, error: "조합 이름을 입력하세요." };
  if (!selected.length) return { combos, error: "저장할 에이전트를 먼저 선택하세요." };
  if (combos.length >= MAX_SAVED_COMBOS) {
    return { combos, error: `조합은 최대 ${MAX_SAVED_COMBOS}개까지 저장할 수 있어요.` };
  }
  const next: SavedCombo = {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: trimmed,
    versionIds: selected.map((agent) => agent.version_id),
    createdAt: now,
  };
  return { combos: [next, ...combos] };
}
