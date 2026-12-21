import { AgentIcon } from "./AgentIcon";
import { Check, Search, Star, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { agentCardMeta, agentSelectionLabel } from "../pages/agentCardUtils";
import type { AgentCard } from "../types/domain";

type Props = {
  agents: AgentCard[];
  selected: string[];
  limit: number;
  favorites: string[];
  onFavorite: (id: string) => void;
  onToggle: (id: string) => void;
  onClose: () => void;
};

export function ChatAgentPicker({ agents, selected, limit, favorites, onFavorite, onToggle, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (window.matchMedia("(min-width: 768px)").matches) dialog.querySelector("input")?.focus();
    return () => dialog.close();
  }, []);
  const query = search.trim().toLowerCase();
  const visible = agents.filter((agent) =>
    [agentSelectionLabel(agent), agent.short_description, agent.long_description, agentCardMeta(agent),
      agent.source === "mine" ? "내 작업 초안" : "공통 Hub 공식"]
      .some((value) => value.toLowerCase().includes(query)),
  );
  const full = selected.length >= limit;
  return (
    <dialog ref={ref} aria-labelledby="picker-title" onCancel={onClose}
      className="fixed inset-x-0 bottom-0 top-auto mx-auto mb-0 max-h-[85dvh] w-full max-w-xl rounded-t-2xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/30 open:flex open:flex-col md:inset-y-0 md:my-auto md:rounded-2xl">
      <div className="shrink-0 px-4 pt-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 id="picker-title" className="text-lg font-semibold">에이전트 선택</h2>
          <button className="grid size-11 place-items-center rounded-lg hover:bg-slate-100" onClick={onClose} aria-label="선택창 닫기"><X size={20} /></button>
        </div>
        <div className="search-field">
          <Search className="search-field-icon" size={17} />
          <input type="search" className="input search-field-input h-11" aria-label="에이전트 검색" placeholder="이름이나 업무로 검색"
            value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <p className="py-3 text-sm text-slate-600" role="status">
          {selected.length}/{limit}개 선택 · {full ? "다른 항목을 고르려면 선택을 해제하세요." : "두 개 이상 고르면 자동으로 협업합니다."}
        </p>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain border-y border-slate-200 px-2">
        {visible.map((agent) => {
          const id = agent.version_id;
          const checked = selected.includes(id);
          const favorite = favorites.includes(id);
          return (
            <div key={id} className={`my-1 flex items-center rounded-xl ${checked ? "bg-sky-50" : "hover:bg-slate-50"}`}>
              <button className="flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-left disabled:opacity-60"
                aria-pressed={checked} disabled={!checked && full} onClick={() => onToggle(id)}>
                <span className={`grid size-5 shrink-0 place-items-center rounded-md border ${checked ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"}`}>
                  {checked && <Check size={14} />}
                </span>
                <span className="hidden sm:inline-flex"><AgentIcon name={agent.name} /></span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block text-sm font-semibold">{agentSelectionLabel(agent)}</span>
                  <span className="mt-1 block break-keep text-sm text-slate-600">{agent.short_description}</span>
                  <span className="mt-1 hidden text-xs text-slate-500 md:block">{agentCardMeta(agent)}</span>
                </span>
              </button>
              <button className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"
                onClick={() => onFavorite(id)} aria-label={`${agent.name} 즐겨찾기`} aria-pressed={favorite}>
                <Star size={18} className={favorite ? "fill-amber-300 text-amber-700" : ""} />
              </button>
            </div>
          );
        })}
        {!visible.length && <p className="p-5 text-center text-sm text-slate-600">
          {agents.length ? "검색 결과가 없습니다. 다른 이름이나 업무를 입력하세요." : "아직 배포된 에이전트가 없습니다. 초안은 Studio에서 테스트하세요."}
        </p>}
      </div>
      <div className="shrink-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button className="button button-primary h-11 w-full" onClick={onClose}>
          {selected.length ? `${selected.length}개 선택 완료` : "닫기"}
        </button>
      </div>
    </dialog>
  );
}
