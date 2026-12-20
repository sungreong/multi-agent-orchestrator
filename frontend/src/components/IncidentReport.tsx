import { Flag, X } from "lucide-react";
import { useRef, useState } from "react";
import { apiFetch } from "../api/client";
import { categories, priorities, type Issue } from "../pages/incidents";
import type { AgentCard } from "../types/domain";

type Target = Pick<AgentCard, "agent_id" | "version_id" | "name" | "version_number">;
type Context = { targets: Target[]; question: string; answer: string };

export function IncidentReport({ runId, agent }: { runId?: string; agent?: Target }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [context, setContext] = useState<Context>();
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [impact, setImpact] = useState("");
  const [category, setCategory] = useState(agent ? "outage" : "answer");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Issue>();
  const target = agent ?? context?.targets.find(t => t.version_id === selected);

  async function open() {
    setReceipt(undefined);
    setConsent(false);
    setError("");
    dialog.current?.showModal();
    if (!runId) return;
    setBusy(true);
    setContext(undefined);
    try {
      const data = await apiFetch<Context>("/api/incidents/runs/" + runId);
      setContext(data);
      setSelected(data.targets.length === 1 ? data.targets[0].version_id : "");
    } catch {
      setError("이 실행의 운영 버전을 확인할 수 없습니다. Hub에서 해당 에이전트를 선택해 신고하세요.");
    } finally { setBusy(false); }
  }

  async function submit() {
    if (!target || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch<Issue>("/api/incidents", { method: "POST", body: JSON.stringify({
        title, category, description, impact, run_id: runId, consent,
        version_id: target.version_id, agent_id: target.agent_id,
      }) });
      setReceipt(result);
      setTitle(""); setDescription(""); setImpact(""); setConsent(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "접수하지 못했습니다. 다시 시도하세요.");
    } finally { setBusy(false); }
  }

  return <>
    <button type="button" className={agent ? "button mt-4 h-9" : "chat-action"} aria-haspopup="dialog"
      aria-label={agent ? agent.name + " 이슈 신고" : "이슈 신고"} onClick={open}>
      <Flag size={15}/>이슈 신고
    </button>
    <dialog ref={dialog} aria-label="운영 이슈 신고" onCancel={e => { if (busy) e.preventDefault(); }}
      onClose={() => setContext(undefined)} className="m-auto max-h-[90dvh] w-[min(34rem,94vw)] overflow-y-auto rounded-2xl p-5 text-left text-slate-900 shadow-xl backdrop:bg-slate-950/40">
      <header className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">운영 이슈 신고</h2>
        <button className="button" disabled={busy} aria-label="신고 창 닫기" onClick={() => dialog.current?.close()}><X size={16}/></button>
      </header>
      {receipt ? <div className="grid gap-4 text-sm">
        <strong role="status">접수 완료 · #{receipt.id.slice(0, 8)} · {receipt.priority} {priorities[receipt.priority]}</strong>
        <a href={"/issues?id=" + receipt.id} target="_blank" rel="noopener" className="button button-primary">처리 현황 열기 (새 탭)</a>
      </div> : <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm">
        {context && context.targets.length > 1 ? <label className="grid gap-1">신고 대상
          <select className="input" value={selected} onChange={e => { setSelected(e.target.value); setConsent(false); }}>
            <option value="">답변에 참여한 에이전트 선택</option>
            {context.targets.map(t => <option key={t.version_id} value={t.version_id}>{t.name} v{t.version_number}</option>)}
          </select>
        </label> : <strong>{target ? target.name + " v" + target.version_number : busy ? "실행 정보 확인 중…" : "실행 정보 없음"}</strong>}
        <p className="text-xs leading-5 text-slate-600">신고자, 해당 에이전트 제작자, 운영자와 관리자만 확인합니다. 개인정보와 비밀번호는 적지 마세요.</p>
        <label className="grid gap-1">이슈 유형<select className="input" value={category} onChange={e => setCategory(e.target.value)}>
          {Object.entries(categories).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
        <input className="input" placeholder="이슈 제목" aria-label="이슈 제목" maxLength={120} value={title} onChange={e => setTitle(e.target.value)}/>
        <textarea className="input min-h-28" placeholder="발생 상황과 기대한 결과를 적어 주세요." aria-label="발생 상황"
          maxLength={4000} value={description} onChange={e => setDescription(e.target.value)}/>
        <input className="input" aria-label="영향 범위" placeholder="영향 범위 · 예) 팀 전체의 문서 검색 불가"
          maxLength={500} value={impact} onChange={e => setImpact(e.target.value)}/>
        {context && <div className="grid gap-2 rounded-lg bg-slate-50 p-3 text-xs leading-5">
          실행 ID, 발생 시각, 모델, 호출 도구명, 오류 코드와 처리 시간이 함께 기록됩니다.
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/>
            이 질문과 전체 답변, 실행 단계 요약 공유에 동의합니다 (선택)
          </label>
          {consent && <div className="max-h-40 overflow-auto whitespace-pre-wrap break-words">
            <strong>질문</strong><p>{context.question}</p><strong>전체 답변</strong><p>{context.answer || "응답 없음"}</p>
          </div>}
        </div>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button type="button" className="button button-primary" disabled={!target || !title.trim() || !description.trim() || !impact.trim()}
          onClick={submit}>신고 접수</button>
      </fieldset>}
    </dialog>
  </>;
}
