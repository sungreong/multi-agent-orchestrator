import { describe, expect, it } from "vitest";
import type { AgentCard } from "../types/domain";
import {
  MAX_SAVED_COMBOS,
  addCombo,
  comboStorageKey,
  loadCombos,
  persistCombos,
  resolveComboAgents,
  sanitizeCombos,
} from "./agentHubCombos";

function card(id: string): AgentCard {
  return {
    agent_id: `a-${id}`,
    version_id: id,
    name: `Agent ${id}`,
    short_description: "",
    long_description: "",
    version_number: 1,
    model_name: "m",
    usage_count: 0,
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

describe("agentHubCombos", () => {
  it("사용자별 키로 분리 저장하고 복원한다", () => {
    const storage = memoryStorage();
    const { combos } = addCombo([], "리뷰팀", [card("v1"), card("v2")]);
    expect(persistCombos("u1", combos, storage)).toBe(true);
    expect(Object.keys(storage.data)).toEqual([comboStorageKey("u1")]);
    expect(loadCombos("u1", 5, storage)[0].versionIds).toEqual(["v1", "v2"]);
    expect(loadCombos("u2", 5, storage)).toEqual([]);
  });

  it("손상된 저장값은 빈 목록으로 처리한다", () => {
    const storage = memoryStorage({ [comboStorageKey("u1")]: "{broken" });
    expect(loadCombos("u1", 5, storage)).toEqual([]);
    expect(sanitizeCombos([{ id: 1 }, null, { id: "x", name: "n", versionIds: [] }], 5)).toEqual([]);
  });

  it("접근 가능한 카드만 최대 개수까지 복원한다", () => {
    const combo = { id: "c", name: "n", versionIds: ["v1", "gone", "v2", "v3"], createdAt: 0 };
    const result = resolveComboAgents(combo, [card("v1"), card("v2"), card("v3")], 2);
    expect(result.agents.map((a) => a.version_id)).toEqual(["v1", "v2"]);
    expect(result.missing).toBe(1);
  });

  it("이름/선택/개수 제한을 검증한다", () => {
    expect(addCombo([], " ", [card("v1")]).error).toBeTruthy();
    expect(addCombo([], "a", []).error).toBeTruthy();
    let combos = [] as ReturnType<typeof addCombo>["combos"];
    for (let i = 0; i < MAX_SAVED_COMBOS; i += 1) combos = addCombo(combos, `c${i}`, [card("v1")], i).combos;
    expect(combos).toHaveLength(MAX_SAVED_COMBOS);
    expect(addCombo(combos, "more", [card("v1")]).error).toBeTruthy();
  });
});
