import { MessageCircleQuestion, X } from "lucide-react";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import type { AgentCard } from "../types/domain";

export function HubInquiry({ agent }: { agent: AgentCard }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [receipt, setReceipt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setError("");
    setBusy(true);
    try {
      const result = await apiFetch<{id: string}>("/api/request-board/questions/" + agent.agent_id, {
        method: "POST", body: JSON.stringify({ title, body, version_id: agent.version_id }),
      });
      setReceipt(result.id);
      setTitle("");
      setBody("");
      void client.invalidateQueries({ queryKey: ["development-requests"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "문의 접수에 실패했습니다.");
    } finally { setBusy(false); }
  }
  return <>
    <button className="button mt-4 h-9" onClick={() => { setReceipt(""); dialog.current?.showModal(); }}>
      <MessageCircleQuestion size={16}/>문의
    </button>
    <dialog ref={dialog} aria-label="에이전트 문의" onCancel={e => { if (busy) e.preventDefault(); }}
      className="m-auto w-[min(32rem,94vw)] rounded-xl p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/40">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">{agent.name} v{agent.version_number} 문의</h2>
        <button className="button" disabled={busy} aria-label="문의 닫기" onClick={() => dialog.current?.close()}><X size={16}/></button>
      </div>
      {receipt ? <div className="grid gap-4"><p role="status">문의 접수 완료 · #{receipt.slice(0,8)}</p>
        <a href="/studio/requests?scope=mine" className="button button-primary">내 요청에서 확인</a>
      </div> : <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <p className="text-sm text-slate-600">작성자와 이 버전의 제작자, 운영자와 관리자만 볼 수 있습니다. 대화 내역과 첨부 문서는 전송되지 않습니다.</p>
        <input className="input" placeholder="문의 제목" aria-label="문의 제목" maxLength={120} value={title} onChange={e => setTitle(e.target.value)}/>
        <textarea className="input min-h-36" placeholder="어떤 점이 궁금하신가요? 민감한 정보는 제외해 주세요." aria-label="문의 내용"
          maxLength={2000} value={body} onChange={e => setBody(e.target.value)}/>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className="button button-primary" disabled={!title.trim() || !body.trim()} onClick={submit}>비공개 문의 보내기</button>
      </fieldset>}
    </dialog>
  </>;
}
