import { TeamAssignments, sameTeam, type Assignment } from "./TeamAssignments";
import { useRef, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { AgentCard } from "../types/domain";
import { AgentMemory } from "./AgentMemory";
import { RunSchedules } from "./RunSchedules";

export type RunSettings = {
  timeout_seconds: number;
  agent_assignments?: Assignment[];
  run_max_output_tokens?: number;
  output_usd_per_million?: number;
  max_output_usd?: number;
};
export const defaults: RunSettings = { timeout_seconds: 180 };

export function ChatRunControls({ agents, selected, settings, onChange, running }: {
  agents: AgentCard[];
  selected: AgentCard[];
  settings: RunSettings;
  onChange: (value: RunSettings) => void;
  running: boolean;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const single = selected.length < 2;
  const [manual, setManual] = useState(false);
  const [rows, setRows] = useState<Assignment[]>([]);
  const assigned = sameTeam(settings.agent_assignments, selected);
  const mode = single ? "실행 설정" : assigned ? "업무 지정" : "자동 협업";
  const limited = settings.timeout_seconds !== 180 || settings.max_output_usd || settings.run_max_output_tokens;
  const label = "실행 설정 · " + mode + (limited ? " · 한도 적용" : "");
  return (
    <div className="flex items-center text-xs">
      <button type="button" className="chat-action" title={label} aria-label={label} aria-haspopup="dialog" disabled={running} onClick={() => {
        setManual(assigned);
        setRows(assigned ? settings.agent_assignments! : selected.map(a => ({ version_id: a.version_id, task: "" })));
        const form = modal.current?.querySelector("form");
        form?.reset();
        form?.querySelector<HTMLInputElement>("[name=price]")?.setCustomValidity("");
        modal.current?.showModal();
      }}>
        <SlidersHorizontal size={17} />
        <span className="flex flex-col items-start leading-4 sm:flex-row sm:gap-1">
          {mode}
          {limited && <span className="font-semibold text-indigo-700">한도</span>}
        </span>
      </button>
      <AgentMemory agents={agents} />
      <RunSchedules agents={agents} selected={selected} />
      <dialog ref={modal} aria-label="실행 설정" className="m-auto max-h-[92dvh] w-[min(94vw,520px)] overflow-auto overscroll-contain rounded-xl p-5 text-sm text-slate-800 backdrop:bg-slate-950/40">
        <form className="grid gap-4 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:p-2" onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const price = Number(data.get("price")) || undefined;
          const cost = Number(data.get("cost")) || undefined;
          const field = e.currentTarget.elements.namedItem("price") as HTMLInputElement;
          if (cost && !price) {
            field.closest("details")?.setAttribute("open", "");
            field.setCustomValidity("비용 한도에 사용할 출력 단가를 입력하세요.");
            field.reportValidity();
            return;
          }
          onChange({
            agent_assignments: manual && sameTeam(rows, selected) ? rows.map(row => ({ ...row, task: row.task.trim() })) : undefined,
            timeout_seconds: Number(data.get("timeout")),
            run_max_output_tokens: Number(data.get("tokens")) || undefined,
            output_usd_per_million: price, max_output_usd: cost,
          });
          modal.current?.close();
        }} onInput={(e) => (e.currentTarget.elements.namedItem("price") as HTMLInputElement).setCustomValidity("")}>
          <header className="flex items-center justify-between"><strong>실행 설정</strong>
            <button type="button" aria-label="닫기" onClick={() => modal.current?.close()}><X size={18} /></button>
          </header>
          {!single && <>
            <p className="leading-6 text-slate-600">질문과 참여 에이전트의 전문 분야에 맞춰 작업 순서와 역할을 자동으로 정합니다. 각 에이전트는 자신에게 연결된 도구만 사용할 수 있습니다.</p>
            <details open={assigned || undefined}>
              <summary className="cursor-pointer font-medium">고급 설정 · 담당 업무 지정</summary>
              <label className="my-3 flex items-center gap-2">
                <input type="checkbox" className="!w-auto" checked={manual} onChange={e => setManual(e.target.checked)}/>
                업무와 순서를 직접 지정
              </label>
              {manual && <TeamAssignments agents={selected} rows={rows} onChange={setRows} sequential />}
            </details>
          </>}
          <details><summary className="cursor-pointer font-medium">실행 시간과 비용 한도 · {settings.timeout_seconds}초</summary>
          <div className="mt-3 grid gap-3">
          <label>제한 시간 (초)<input name="timeout" type="number" required min={5} max={900} defaultValue={settings.timeout_seconds} /></label>
          <label>전체 출력 토큰 한도<input name="tokens" type="number" min={1} max={1000000} defaultValue={settings.run_max_output_tokens} placeholder="선택 사항" /></label>
          <label>출력 100만 토큰당 단가 (USD)<input name="price" type="number" step="any" min={0.000001} max={1000000} defaultValue={settings.output_usd_per_million} /></label>
          <label>예상 출력 비용 한도 (USD)<input name="cost" type="number" step="any" min={0.000001} max={10000} defaultValue={settings.max_output_usd} /></label>
          <p className="text-xs leading-relaxed text-slate-600">현재 채팅에 적용됩니다. 모든 모델에 같은 단가를 사용하며 입력 비용은 제외합니다. 실제 청구액은 다를 수 있습니다.</p>
          </div></details>
          <button className="button button-primary">적용</button>
        </form>
      </dialog>
    </div>
  );
}
