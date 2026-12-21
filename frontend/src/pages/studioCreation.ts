import type { AgentStarterTemplate } from "../components/AgentStarterTemplates";

export type Creation = {
  selectedStarterTemplateId: string | null;
  name: string;
  description: string;
  prompt: string;
  exampleQuestions: string[];
  testInput: string;
  selectedToolIds: string[];
  modelName: string;
  modelProvider: string;
  searchMode?: string;
  temperature: number;
  maxOutputTokens: number;
};

export const MIN_PROMPT = 40;

export function missingField(name: string, description: string, prompt: string, questions: string[], modelReady: boolean) {
  if (!name.trim()) return "이름을 입력하세요.";
  if (!description.trim()) return "설명을 입력하세요.";
  const remaining = MIN_PROMPT - prompt.trim().length;
  if (remaining > 0) return "지시문을 " + remaining + "자 더 입력하세요.";
  if (!questions.some(q => q.trim())) return "예시 질문을 한 개 이상 입력하세요.";
  if (!modelReady) return "관리자에게 모델 활성화를 요청하세요.";
  return "";
}

export function templateChanged(current: Pick<Creation, "name" | "description" | "prompt" | "exampleQuestions">, template?: AgentStarterTemplate) {
  return !template || current.name !== template.name || current.description !== template.shortDescription ||
    current.prompt !== template.prompt || JSON.stringify(current.exampleQuestions) !== JSON.stringify(template.exampleQuestions);
}

const key = (id: string) => "studio.new.v1." + id;

export function readCreation(id?: string): Creation | null {
  if (!id) return null;
  try {
    const item = JSON.parse(sessionStorage.getItem(key(id)) ?? "null");
    if (!item || ![item.name, item.description, item.prompt, item.testInput, item.modelName, item.modelProvider]
      .every(value => typeof value === "string")) return null;
    if (item.selectedStarterTemplateId !== null && typeof item.selectedStarterTemplateId !== "string") return null;
    if (![item.exampleQuestions, item.selectedToolIds].every(list => Array.isArray(list) &&
      list.every(value => typeof value === "string"))) return null;
    if (!Number.isFinite(item.temperature) || !Number.isFinite(item.maxOutputTokens)) return null;
    return item;
  } catch {
    return null;
  }
}

export function storeCreation(id: string | undefined, draft: Creation | null) {
  if (!id) return false;
  try {
    if (draft) sessionStorage.setItem(key(id), JSON.stringify(draft));
    else sessionStorage.removeItem(key(id));
    return true;
  } catch {
    return false;
  }
}
