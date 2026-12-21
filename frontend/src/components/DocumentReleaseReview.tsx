import { Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AgentVersionDiffViewer } from "./admin/AgentVersionDiffViewer";
import type { Agent, AgentVersion, PromptAsset } from "../types/domain";

const uses = { rag: "문서 검색", prompt_context: "프롬프트 포함", system_prompt: "시스템 지시문" };

type Entry = Pick<PromptAsset, "document_meta" | "file_name" | "checksum" | "usage_mode">;

export function documentChanges(current: Entry[], previous: Entry[]) {
  const remaining = [...previous];
  const changes: string[] = [];
  for (const item of current) {
    const index = remaining.findIndex(a => a.file_name === item.file_name);
    if (index === -1) {
      changes.push("추가 · " + item.file_name + " · " + uses[item.usage_mode]);
      continue;
    }
    const [old] = remaining.splice(index, 1);
    const parts = [];
    if ("document_meta" in old && (old.document_meta?.version_tag ?? "") !== (item.document_meta?.version_tag ?? ""))
      parts.push("태그 " + (old.document_meta?.version_tag || "없음") + " → " + (item.document_meta?.version_tag || "없음"));
    if ("document_meta" in old && JSON.stringify(old.document_meta?.keywords ?? []) !== JSON.stringify(item.document_meta?.keywords ?? []))
      parts.push("검색 키워드 변경");
    if (old.checksum !== item.checksum) parts.push("원문 수정");
    if (old.usage_mode !== item.usage_mode) parts.push(uses[old.usage_mode] + " → " + uses[item.usage_mode]);
    if (parts.length) changes.push(item.file_name + " · " + parts.join(" · "));
  }
  return changes.concat(remaining.map(item => "삭제 · " + item.file_name));
}

type Props = {
  agent: Agent;
  lastTest?: Entry[];
  name: string; draft: AgentVersion; published?: AgentVersion; note: string; dirty: boolean;
  onNote: (note: string) => void; onClose: () => void; onConfirm: () => Promise<void>;
};

export function DocumentReleaseReview({ agent, lastTest, name, draft, published, note, dirty, onNote, onClose, onConfirm }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const changes = documentChanges(draft.prompt_assets, published?.prompt_assets ?? []);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function submit() {
    if (sending) return;
    setSending(true);
    try { await onConfirm(); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : "배포 요청에 실패했습니다."); }
    finally { setSending(false); }
  }

  return (
    <dialog ref={dialog} aria-label="배포 요청 확인" className="m-auto w-[min(94vw,64rem)] max-h-[90dvh] overflow-auto max-w-full rounded-xl bg-white p-5 text-slate-900 backdrop:bg-slate-950/40"
      onKeyDown={e => { if (e.key === "Escape") e.stopPropagation(); }}
      onCancel={e => { e.preventDefault(); if (!sending) onClose(); }}>
      <h3 className="break-words text-lg font-semibold">{name} 배포 요청</h3>
      <p className="mt-2 text-sm leading-6 text-slate-700">
        {dirty && "초안을 다시 저장해 주세요. "}요청자와 다른 운영자가 승인해야 배포됩니다. 승인 전까지 기존 운영 버전은 유지됩니다.
        요청 후 초안을 수정해도 이번 심사에는 반영되지 않습니다.
      </p>
      <div className="mt-4"><AgentVersionDiffViewer agent={agent} reviewVersion={draft}/></div>
      <section className="my-4 rounded-lg border border-slate-200 p-3 text-sm">
        <strong>{published ? "운영 v" + published.version_number + " 대비" : "첫 배포"} · 문서 {draft.prompt_assets.length}개</strong>
        <ul className="mt-2 max-h-48 space-y-1 overflow-auto break-words text-slate-700">
          {changes.map((line, i) => <li key={i}>{line}</li>)}
          {!changes.length && <li>문서 변경 없음</li>}
        </ul>
      </section>
      {(draft.prompt_assets.length > 0 || !!lastTest?.length) && (
        <p className="mb-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          {!lastTest ? "이 브라우저에 현재 초안의 문서 테스트 기록이 없습니다." :
            documentChanges(draft.prompt_assets, lastTest).length
            ? "마지막 테스트 후 문서가 변경됐습니다. 배포 전에 다시 테스트하는 것을 권장합니다."
            : "최근 테스트에서 사용한 문서와 동일합니다."}
        </p>
      )}
      <label className="grid gap-2 text-sm font-medium">배포 메모 (선택)
        <textarea className="input min-h-20" disabled={sending} maxLength={500} value={note}
          placeholder="예: 환불 기간 7일에서 30일로 변경" onChange={e => onNote(e.target.value)} />
      </label>
      {changes.length > 0 && <button className="button mt-2 text-xs" disabled={sending || note.length >= 500}
        onClick={() => onNote([note, ...changes].filter(Boolean).join("\n").slice(0, 500))}>문서 변경 요약 넣기</button>}
      {error && <p role="alert" className="mt-3 text-sm text-rose-800">{error}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button className="button" disabled={sending} onClick={onClose}>돌아가기</button>
        <button className="button button-primary" disabled={sending || dirty} onClick={submit}>
          <Send size={15} />{sending ? "요청 중…" : "배포 검토 요청"}
        </button>
      </div>
    </dialog>
  );
}
