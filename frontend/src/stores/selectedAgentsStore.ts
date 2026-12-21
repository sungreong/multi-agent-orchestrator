import { create } from "zustand";
import type { AgentCard } from "../types/domain";

type SelectedAgentsState = {
  selected: AgentCard[];
  maxSelectedAgents: number;
  add: (agent: AgentCard) => void;
  setSelected: (agents: AgentCard[]) => void;
  setMaxSelectedAgents: (count: number) => void;
  remove: (versionId: string) => void;
  clear: () => void;
};

export const DEFAULT_MAX_SELECTED_AGENTS = 5;

export const useSelectedAgentsStore = create<SelectedAgentsState>((set) => ({
  selected: [],
  maxSelectedAgents: DEFAULT_MAX_SELECTED_AGENTS,
  add: (agent) =>
    set((state) => {
      if (state.selected.some((item) => item.version_id === agent.version_id)) {
        return state;
      }
      return { selected: [...state.selected, agent].slice(0, state.maxSelectedAgents) };
    }),
  setSelected: (agents) =>
    set((state) => {
      const nextSelected = agents.filter((agent, i) => agents.findIndex(item => item.version_id === agent.version_id) === i)
        .slice(0, state.maxSelectedAgents);
      return sameAgentSelection(state.selected, nextSelected) ? state : { selected: nextSelected };
    }),
  setMaxSelectedAgents: (count) =>
    set((state) => {
      const maxSelectedAgents = Math.max(1, Math.floor(count));
      const nextSelected = state.selected.slice(0, maxSelectedAgents);
      if (state.maxSelectedAgents === maxSelectedAgents && sameAgentSelection(state.selected, nextSelected)) {
        return state;
      }
      return { maxSelectedAgents, selected: nextSelected };
    }),
  remove: (versionId) =>
    set((state) => {
      const nextSelected = state.selected.filter((item) => item.version_id !== versionId);
      return nextSelected.length === state.selected.length ? state : { selected: nextSelected };
    }),
  clear: () => set((state) => (state.selected.length ? { selected: [] } : state)),
}));

function sameAgentSelection(left: AgentCard[], right: AgentCard[]) {
  if (left.length !== right.length) return false;
  return left.every((agent, index) => agent.agent_id === right[index].agent_id && agent.version_id === right[index].version_id);
}
