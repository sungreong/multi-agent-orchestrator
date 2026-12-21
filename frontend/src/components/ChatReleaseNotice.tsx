import { useEffect, useState } from "react";
import { useSelectedAgentsStore } from "../stores/selectedAgentsStore";
import { useToastStore } from "../stores/toastStore";
import type { AgentCard, ChatSessionAgentNotice } from "../types/domain";

export function reconcileReleases(team: AgentCard[], catalog: AgentCard[]) {
  const next: AgentCard[] = [];
  const notices: ChatSessionAgentNotice[] = [];
  for (const previous of team) {
    const current = catalog.find(a => a.agent_id === previous.agent_id);
    if (current && !next.some(a => a.version_id === current.version_id)) next.push(current);
    if (current?.version_id === previous.version_id) continue;
    notices.push({
      type: current ? "updated" : "removed", name: previous.name,
      agent_id: previous.agent_id, previous_version_id: previous.version_id,
      current_version_id: current?.version_id,
      message: current
        ? previous.name + " v" + previous.version_number + " → " + (current.name !== previous.name ? current.name + " " : "") + "v" + current.version_number + " · 업데이트 완료"
        : previous.name + " v" + previous.version_number + " · 운영이 중단되어 현재 사용할 수 없습니다.",
    });
  }
  return { next, notices };
}

export function useReleaseWatch(catalog: AgentCard[], enabled: boolean, visible: boolean) {
  const team = useSelectedAgentsStore(s => s.selected);
  const select = useSelectedAgentsStore(s => s.setSelected);
  const show = useToastStore(s => s.show);
  const [changes, setChanges] = useState<ChatSessionAgentNotice[]>([]);
  useEffect(() => {
    if (!enabled || !team.length || team !== useSelectedAgentsStore.getState().selected) return;
    const { next, notices } = reconcileReleases(team, catalog);
    if (!notices.length) return;
    select(next);
    setChanges(previous => [...previous.filter(p => !notices.some(n => n.agent_id === p.agent_id)), ...notices]);
    if (!visible) {
      show({ kind: notices.some(n => n.type === "removed") ? "warning" : "info",
        title: "사용 중인 에이전트 변경", message: notices.map(n => n.message).join(" ") });
    }
  }, [catalog, enabled, team, select, show, visible]);
  return { changes, setChanges };
}

export function ChatReleaseNotice({ changes, onReplace, onReset, onDismiss }: {
  changes: ChatSessionAgentNotice[]; onReplace: () => void; onReset: () => void; onDismiss: () => void;
}) {
  if (!changes.length) return null;
  const missing = changes.some(n => n.type === "removed");
  return <section className="mx-auto w-full max-w-4xl shrink-0 px-3 py-2">
    <div className={`max-h-[28dvh] overflow-auto rounded-xl border p-3 text-sm ${missing ? "border-amber-300 bg-amber-50" : "border-indigo-200 bg-indigo-50"}`}>
      <div role="status" className="break-words">
        {changes.map((n, index) => <p key={index}>{n.message}</p>)}
        <p className="mt-1 text-xs leading-5 text-slate-700">{missing
          ? "기존 대화는 남아 있습니다. 다른 에이전트를 선택하거나 작성 중인 질문으로 새 대화를 시작하세요."
          : "다음 질문부터 새 버전이 답변합니다. 이전 답변은 그대로 유지됩니다."}</p>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {missing && <button className="button button-primary" onClick={onReplace}>다른 에이전트 선택</button>}
        <button className="button" onClick={onReset}>새 대화 시작</button>
        <button className="button" onClick={onDismiss}>확인</button>
      </div>
    </div>
  </section>;
}
