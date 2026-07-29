import { Bot, Building2, Check, FilePlus2, MessageSquare } from "lucide-react";
import type { AgentCard } from "../types/domain";
import { agentSelectionLabel } from "../pages/agentCardUtils";

type Props = {
  selected: AgentCard[];
  maxSelectedAgents: number;
  isSingleAgent: boolean;
  onOpenAgentPicker: () => void;
  onOpenHub?: () => void;
  onOpenStudio?: () => void;
  onUseExample: (value: string) => void;
};

export function ChatQuickStart({
  selected,
  maxSelectedAgents,
  isSingleAgent,
  onOpenAgentPicker,
  onOpenHub,
  onOpenStudio,
  onUseExample,
}: Props) {
  const selectedCount = selected.length;
  return (
    <div className="w-full max-w-3xl">
      <div className="mb-4 text-center">
        <div
          className="mx-auto mb-3 flex h-10 w-10 items-center justify-center border border-slate-200 bg-white text-slate-600 shadow-sm"
          style={{ borderRadius: 8 }}
        >
          <MessageSquare size={20} />
        </div>
        <h2 className="text-2xl font-semibold">{selectedCount ? "간단히 입력해서 테스트하세요" : "먼저 실행할 Agent를 선택하세요"}</h2>
        <p className="mt-2 text-sm text-slate-500">
          {isSingleAgent
            ? `${agentSelectionLabel(selected[0])} 단독 실행`
            : selectedCount
              ? `${selectedCount}개 Agent가 함께 답하고 Trace에서 역할별 출력을 확인합니다.`
              : "Agent를 고른 뒤 질문을 입력하면 바로 테스트 대화가 시작됩니다."}
        </p>
      </div>

      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-slate-950">빠른 테스트</div>
            <span className="border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-500" style={{ borderRadius: 999 }}>
              {selectedCount}/{maxSelectedAgents}
            </span>
          </div>
          <ol className="mt-2 grid gap-1.5 text-sm text-slate-600">
            <QuickStep done={selectedCount > 0} label="Agent 선택" />
            <QuickStep done={false} label="질문 입력" />
            <QuickStep done={false} label="답변과 Trace 확인" />
          </ol>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className="button button-primary h-9" onClick={onOpenAgentPicker}>
              <Bot size={15} /> Agent 추가
            </button>
            {onOpenHub ? (
              <button className="button h-9" onClick={onOpenHub}>
                <Building2 size={15} /> Hub에서 찾기
              </button>
            ) : null}
          </div>
        </section>

        <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
          <div className="font-semibold text-slate-950">심화 설계</div>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            역할, 문서, Tool, 테스트 케이스까지 정해야 하면 Studio에서 초안을 만들고 검증한 뒤 Chat에서 사용합니다.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {onOpenStudio ? (
              <button className="button h-9" onClick={onOpenStudio}>
                <FilePlus2 size={15} /> Studio에서 만들기
              </button>
            ) : null}
            <button className="button h-9" onClick={() => onUseExample("선택한 Agent들이 이 요구사항을 어떻게 나눠서 처리할지 테스트해줘.")}>
              예시 질문 넣기
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

function QuickStep({ done, label }: { done: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2">
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center border text-[11px] ${
          done ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-400"
        }`}
        style={{ borderRadius: 999 }}
      >
        {done ? <Check size={12} /> : "·"}
      </span>
      {label}
    </li>
  );
}
