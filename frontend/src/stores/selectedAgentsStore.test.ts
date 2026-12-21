import { afterEach, describe, expect, it } from "vitest";
import { moveAssignment, sameTeam } from "../components/TeamAssignments";
import { useAuthStore } from "./authStore";
import type { AgentCard } from "../types/domain";
import { useSelectedAgentsStore } from "./selectedAgentsStore";

function makeAgent(index: number): AgentCard {
  return {
    agent_id: `agent-${index}`,
    version_id: `version-${index}`,
    name: `Agent ${index}`,
    short_description: "Short",
    long_description: "Long",
    version_number: 1,
    model_name: "fake-deterministic",
    usage_count: 0,
  };
}

afterEach(() => {
  useSelectedAgentsStore.getState().setMaxSelectedAgents(5);
  useSelectedAgentsStore.getState().clear();
});

describe("selectedAgentsStore", () => {
  it("clears private agent selections at logout", () => {
    useSelectedAgentsStore.getState().add(makeAgent(1));
    useAuthStore.getState().logout();
    expect(useSelectedAgentsStore.getState().selected).toEqual([]);
  });

  it("stores multi-selected agents in order and caps them at five", () => {
    const agents = Array.from({ length: 6 }, (_, index) => makeAgent(index + 1));

    useSelectedAgentsStore.getState().setSelected(agents);

    expect(useSelectedAgentsStore.getState().selected.map((agent) => agent.agent_id)).toEqual([
      "agent-1",
      "agent-2",
      "agent-3",
      "agent-4",
      "agent-5",
    ]);
  });

  it("deduplicates restored teams before applying the limit and keeps assignments bound to versions", () => {
    const team = [makeAgent(1), makeAgent(2)];
    const store = useSelectedAgentsStore.getState();
    store.setMaxSelectedAgents(2);
    store.setSelected([team[0], ...team]);
    expect(useSelectedAgentsStore.getState().selected).toEqual(team);
    const rows = team.map(a => ({ version_id: a.version_id, task: a.name }));
    const reordered = moveAssignment(rows, 1, -1);
    expect(reordered[0]).toEqual(rows[1]);
    expect(sameTeam(reordered, team)).toBe(true);
    expect(sameTeam(reordered, [team[0], makeAgent(3)])).toBe(false);
  });

  it("does not add duplicate selected versions", () => {
    const agent = makeAgent(1);

    useSelectedAgentsStore.getState().add(agent);
    useSelectedAgentsStore.getState().add(agent);

    expect(useSelectedAgentsStore.getState().selected).toHaveLength(1);
  });

  it("keeps separate versions of the same agent selectable", () => {
    const draft = makeAgent(1);
    const published = { ...draft, version_id: "version-1-published" };

    useSelectedAgentsStore.getState().add(draft);
    useSelectedAgentsStore.getState().add(published);

    expect(useSelectedAgentsStore.getState().selected.map((agent) => agent.version_id)).toEqual([
      "version-1",
      "version-1-published",
    ]);
  });

  it("does not replace selected state when the same agents are restored again", () => {
    const agents = [makeAgent(1), makeAgent(2)];
    useSelectedAgentsStore.getState().setSelected(agents);
    const selected = useSelectedAgentsStore.getState().selected;

    useSelectedAgentsStore.getState().setSelected([...agents]);

    expect(useSelectedAgentsStore.getState().selected).toBe(selected);
  });

  it("removes agents by version id", () => {
    useSelectedAgentsStore.getState().setSelected([makeAgent(1), makeAgent(2)]);

    useSelectedAgentsStore.getState().remove("version-1");

    expect(useSelectedAgentsStore.getState().selected.map((agent) => agent.version_id)).toEqual(["version-2"]);
  });

  it("uses the runtime max selection limit", () => {
    const agents = Array.from({ length: 4 }, (_, index) => makeAgent(index + 1));

    useSelectedAgentsStore.getState().setMaxSelectedAgents(3);
    useSelectedAgentsStore.getState().setSelected(agents);

    expect(useSelectedAgentsStore.getState().selected.map((agent) => agent.agent_id)).toEqual([
      "agent-1",
      "agent-2",
      "agent-3",
    ]);
  });
});
