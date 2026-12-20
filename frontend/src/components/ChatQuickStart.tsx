import { AgentIcon } from "./AgentIcon";
import { Bot, ChevronRight, Compass, Lightbulb, Star } from "lucide-react";
import type { AgentCard } from "../types/domain";
import { agentSelectionLabel } from "../pages/agentCardUtils";

type Props = {
  selected: AgentCard[];
  available?: AgentCard[];
  favorites?: string[];
  recent?: string[];
  onChoose?: (id: string) => void;
  hasInput?: boolean;
  modeLabel?: string;
  isSingleAgent: boolean;
  onOpenAgentPicker: () => void;
  onOpenHub?: () => void;
  onOpenStudio?: () => void;
  onUseExample: (value: string) => void;
};

export function ChatQuickStart({
  selected, available = [], favorites = [], recent = [], onChoose, hasInput, modeLabel,
  isSingleAgent,
  onOpenAgentPicker,
  onOpenHub,
  onOpenStudio,
  onUseExample,
}: Props) {
  const selectedCount = selected.length;
  const byId = new Map(available.map((agent) => [agent.version_id, agent]));
  const shortcuts = [...new Set([...favorites, ...recent])]
    .map((id) => byId.get(id)).filter((agent): agent is AgentCard => Boolean(agent)).slice(0, 3);
  const suggestions = shortcuts.length ? shortcuts : [...available].sort((a,b) => b.usage_count - a.usage_count).slice(0, 3);

  return (
    <div className="mx-auto w-full max-w-lg text-center">
      {selectedCount > 0 && (
        <div className="mb-4 flex flex-wrap justify-center gap-2">
          {selected.map(agent => <span key={agent.version_id} title={agent.name}><AgentIcon name={agent.name} /></span>)}
        </div>
      )}
      <h2 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">
        {selectedCount || !hasInput ? "무엇을 물어볼까요?" : "누구에게 질문할까요?"}
      </h2>
      <p className="mt-3 break-keep text-sm leading-6 text-slate-600 [overflow-wrap:anywhere]">
        {isSingleAgent
          ? `${agentSelectionLabel(selected[0])} 에이전트가 답변합니다.`
          : selectedCount
            ? modeLabel
              ? `${selectedCount}개 선택 · ${modeLabel}`
              : `${selectedCount}개 에이전트의 답변을 종합합니다.`
            : "질문을 먼저 쓰거나 아래에서 에이전트를 선택하세요."}
      </p>
      {!selectedCount && suggestions.length > 0 && onChoose && (
        <div className="mx-auto mt-4 max-w-md sm:mt-6 text-left">
          <h3 className="mb-2 px-1 text-xs font-semibold text-slate-600">
            {shortcuts.length ? "즐겨찾기 및 최근 사용" : "바로 선택"}
          </h3>
          <div className="rounded-2xl border border-slate-200 bg-white p-1">
            {suggestions.map((agent) => (
              <button key={agent.version_id} onClick={() => onChoose(agent.version_id)}
                className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left hover:bg-slate-50 sm:gap-3 sm:py-3">
                <AgentIcon name={agent.name} />
                <span className="min-w-0 flex-1">
                  <span className="block break-keep text-sm font-semibold [overflow-wrap:anywhere]">{agentSelectionLabel(agent)}</span>
                  <span className="mt-0.5 block break-keep text-[13px] leading-5 text-slate-600 [overflow-wrap:anywhere] sm:text-sm">{agent.short_description}</span>
                </span>
                {favorites.includes(agent.version_id) && <Star size={16} aria-label="즐겨찾기" className="shrink-0 fill-amber-300 text-amber-700" />}
                <ChevronRight size={16} className="shrink-0 text-slate-500" />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap sm:mt-5 items-center justify-center gap-3">
        {selectedCount > 0 && !hasInput && (
          <button className="button h-11" onClick={() => onUseExample("이 계획에서 빠진 내용과 예상되는 위험을 정리해 줘.")}>
            <Lightbulb size={16} /> 예시 질문 넣기
          </button>
        )}
        {!selectedCount && (
          <button className="button button-primary h-11" onClick={onOpenAgentPicker}>
            <Bot size={17} /> 에이전트 선택
          </button>
        )}
        {!selectedCount && onOpenHub && (
          <button className="inline-flex h-11 items-center gap-1.5 px-2 text-sm text-slate-600 hover:underline" onClick={onOpenHub}><Compass size={16} /> Hub에서 찾기</button>
        )}
        {!selectedCount && !available.length && onOpenStudio && (
          <button className="h-11 text-sm text-slate-600 hover:underline" onClick={onOpenStudio}>Studio에서 만들기</button>
        )}
      </div>
    </div>
  );
}
