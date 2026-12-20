import type { Agent, AgentVersion } from "../types/domain";

export function normalizeExampleQuestions(questions: string[]) {
  const seen = new Set<string>();
  return questions
    .map((question) => question.trim())
    .filter((question) => {
      if (!question || seen.has(question)) return false;
      seen.add(question);
      return true;
    })
    .slice(0, 3);
}

export function documentToolOrder(toolType: string) {
  if (toolType === "rag") return 0;
  if (toolType === "grep") return 1;
  return 2;
}

export function defaultCloneName(sourceName: string) {
  const suffix = " 복제본";
  return `${sourceName.slice(0, 255 - suffix.length)}${suffix}`;
}

export function hasDraftFormChanges(
  agent: Agent,
  version: AgentVersion,
  current: {
    name: string;
    description: string;
    prompt: string;
    exampleQuestions: string[];
    modelProvider: string;
    modelName: string;
    searchMode?: string;
    temperature: number;
    maxOutputTokens: number;
    toolIds: string[];
  },
) {
  return (
    agent.name !== current.name ||
    agent.short_description !== current.description ||
    agent.long_description !== current.description ||
    version.system_prompt !== current.prompt ||
    version.model_provider !== current.modelProvider ||
    version.model_name !== current.modelName ||
    (version.runtime_config_json?.search_mode ?? "auto") !== (current.searchMode ?? "auto") ||
    version.temperature !== current.temperature ||
    version.max_output_tokens !== current.maxOutputTokens ||
    !sameOrderedList(version.example_questions, current.exampleQuestions) ||
    !sameOrderedList(version.tools.map((tool) => tool.id), current.toolIds)
  );
}

function sameOrderedList(left: string[], right: string[]) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}
