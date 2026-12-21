import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, RotateCcw, Save, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api/client";
import { useToastStore } from "../stores/toastStore";
import type { PromptAsset } from "../types/domain";
import { MarkdownChanges, markdownChanges } from "./MarkdownChanges";
import { documentDate, DocumentLabels, LabelBadges, labelsFrom, matchesDocument, readLabels, type LabelInput } from "./DocumentLabels";

type Revision = Pick<PromptAsset, "document_meta" | "file_name" | "checksum" | "usage_mode" | "created_at"> & {
  id: number; revision_number: number; actor: string; version_number: number; action: string; note: string;
  reason?: string; parent_id?: number | null; restored_from?: number | null;
};
type Source = Pick<PromptAsset, "checksum" | "usage_mode"> & { content: string };
const actions: Record<string, string> = {
  created: "등록", edited: "수정", restored: "복원", deleted: "삭제 전", mode: "용도 변경",
  baseline: "변경 전", promoted: "지시문 적용",
};
const usage = { rag: "검색용", prompt_context: "프롬프트 포함", system_prompt: "시스템 지시문" };
const base = (id: string) => "/api/prompt-assets/agents/" + id;
export const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();
export const historyKey = (agentId: string) => ["document-history", agentId];

export function useDocumentHistory(agentId: string, enabled: boolean) {
  return useQuery({
    queryKey: historyKey(agentId), enabled,
    queryFn: () => apiFetch<Revision[]>(base(agentId) + "/history"),
  });
}

function versionName(row: Revision) {
  const tag = row.document_meta?.version_tag;
  return "v" + row.revision_number + (tag ? " · " + tag : "");
}

function SavedChange({ revision, rows, agentId, text }: {
  revision: Revision; rows: Revision[]; agentId: string; text: string;
}) {
  const parent = rows.find(row => row.id === revision.parent_id);
  const source = rows.find(row => row.id === revision.restored_from);
  const title = (parent ? versionName(parent) + " → " : "") + versionName(revision);
  const differs = !!parent && parent.checksum !== revision.checksum;
  const original = useQuery({
    queryKey: ["document-revision", agentId, parent?.id],
    queryFn: () => apiFetch<Source>(base(agentId) + "/content?revision_id=" + parent!.id),
    enabled: differs, gcTime: 0,
  });
  return <section aria-label="저장된 변경 기록" className="grid min-w-0 gap-3 rounded-lg border bg-slate-50 p-4">
    <h4 className="break-words text-base font-bold">{title}</h4>
    <p className="text-xs text-slate-600">{actions[revision.action]} · {revision.actor} · {documentDate(revision.created_at)}</p>
    {source && <p>{versionName(source)}에서 복원</p>}
    {parent && parent.usage_mode !== revision.usage_mode && <p>용도 · {usage[parent.usage_mode]} → {usage[revision.usage_mode]}</p>}
    {parent && JSON.stringify(readLabels(parent).keywords) !== JSON.stringify(readLabels(revision).keywords) &&
      <p className="break-words">키워드 · {readLabels(parent).keywords.join(", ") || "없음"} → {readLabels(revision).keywords.join(", ") || "없음"}</p>}
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
      <dt className="font-medium text-slate-600">변경 내용</dt>
      <dd className="whitespace-pre-wrap break-words">{revision.note || "기록 없음"}</dd>
      <dt className="font-medium text-slate-600">변경 이유</dt>
      <dd className="whitespace-pre-wrap break-words">{revision.reason || "기록 없음"}</dd>
    </dl>
    {differs ? original.data
      ? <MarkdownChanges before={original.data.content} after={text} restoring={false} filename={revision.file_name}
          historyTitle={"문서 v" + parent.revision_number + " → v" + revision.revision_number} />
      : original.isError ? <p role="alert">이전 버전 원문을 불러오지 못했습니다.</p> : <p role="status">이전 버전을 불러오는 중…</p>
      : parent ? <p>원문 변경 없음</p> : !source && revision.action === "edited" && <p>이전 버전 연결 기록이 없습니다.</p>}
  </section>;
}

type Limits = { max_prompt_asset_bytes: number; max_prompt_asset_chars: number };

export async function readReplacement(file: File, limits?: Limits) {
  if (limits && file.size > limits.max_prompt_asset_bytes) throw new Error("파일 크기 한도를 초과했습니다.");
  const bytes = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("UTF-8 텍스트 파일을 선택하세요."); }
  if (limits && text.length > limits.max_prompt_asset_chars) throw new Error("문서 글자 수 한도를 초과했습니다.");
  if (!text.trim()) throw new Error("파일에 문서 내용이 없습니다.");
  return text;
}

type Props = {
  limits?: Limits;
  agentId: string; versionId: string; canManage: boolean; assets: PromptAsset[];
  proposed?: LabelInput;
  revisions: Revision[]; initial?: PromptAsset; replacement?: string; onClose: (saved?: boolean) => void;
};

export function DocumentRevisions({ agentId, versionId, canManage, assets, revisions, initial, replacement, proposed, limits, onClose }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const cache = useQueryClient();
  const toast = useToastStore(s => s.show);
  const [revision, setRevision] = useState<Revision>();
  const [edited, setEdited] = useState(replacement);
  const [upload, setUpload] = useState(replacement === undefined ? 0 : 1);
  const original = readLabels(initial);
  const defaults = { tag: original.version_tag, terms: original.keywords.join(", ") };
  const [input, setInput] = useState({
    tag: proposed?.tag.trim() || defaults.tag, terms: proposed?.terms.trim() || defaults.terms,
  });
  const [search, setSearch] = useState("");
  const noteField = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rows = initial ? revisions.filter(r => nameKey(r.file_name) === nameKey(initial.file_name)) : revisions;
  const target = initial ?? assets.find(a => revision && nameKey(a.file_name) === nameKey(revision.file_name));
  const current = useQuery({
    queryKey: ["document-source", agentId, target?.id, target?.checksum, target?.usage_mode],
    queryFn: () => apiFetch<Source>(base(agentId) + "/content?asset_id=" + target!.id),
    enabled: Boolean(target), gcTime: 0, refetchOnWindowFocus: false,
  });
  const previous = useQuery({
    queryKey: ["document-revision", agentId, revision?.id],
    queryFn: () => apiFetch<Source>(base(agentId) + "/content?revision_id=" + revision!.id),
    enabled: Boolean(revision), gcTime: 0,
  });
  const text = revision ? previous.data?.content : edited ?? current.data?.content;
  const labels = labelsFrom(input);
  const labelsChanged = JSON.stringify(labels) !== JSON.stringify(original);
  const changed = labelsChanged || (edited !== undefined && edited !== current.data?.content);
  const writing = !!(reason.trim() || note.trim());
  const latest = rows.find(row => target && nameKey(row.file_name) === nameKey(target.file_name) &&
    row.checksum === target.checksum && row.usage_mode === target.usage_mode &&
    row.document_meta?.modified_at === target.document_meta?.modified_at && row.action !== "deleted");
  const editable = canManage && target?.usage_mode !== "system_prompt";
  const restoreMode = revision?.usage_mode === "system_prompt" ? "prompt_context" : revision?.usage_mode;
  const same = revision && target && target.checksum === revision.checksum && target.usage_mode === restoreMode &&
    JSON.stringify(readLabels(target)) === JSON.stringify(readLabels(revision));

  useEffect(() => {
    const el = modal.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function choose(row?: Revision) {
    if (writing && !window.confirm("작성 중인 변경 기록을 버리고 이동할까요?")) return;
    setRevision(row); setNote(""); setReason(""); setError("");
  }
  function close() {
    if (!busy && (!(changed || writing) || window.confirm("저장하지 않은 문서 수정을 버릴까요?"))) onClose();
  }
  async function save() {
    if (busy || !editable || !text?.trim() || (target && !current.data)) return;
    if (!revision && (labels.keywords.length > 20 || labels.keywords.some(k => k.length > 40))) {
      setError("키워드는 최대 20개, 각각 40자까지 입력하세요.");
      return;
    }
    if (revision && !window.confirm(revision.file_name + " 문서를 이 시점으로 복원할까요? 현재 내용은 이력에 남습니다.")) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(base(agentId) + "/revisions", {
        method: "POST",
        body: JSON.stringify({
          labels: revision ? undefined : labels, expected_revision: target?.document_meta?.modified_at ?? "",
          version_id: versionId, asset_id: target?.id, checksum: target?.checksum,
          usage_mode: target?.usage_mode, note, reason, revision_id: revision?.id, content: revision ? undefined : text,
        }),
      });
      await Promise.all([["mine-agents"], historyKey(agentId), ["tools"]].map(queryKey => cache.invalidateQueries({ queryKey })));
      toast({ kind: "success", title: revision ? "초안 문서 복원됨" : "초안 문서 저장됨", message: "배포 전 테스트에서 변경 내용을 확인하세요." });
      onClose(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "문서를 저장하지 못했습니다.");
    } finally { setBusy(false); }
  }

  return (
    <dialog ref={modal} aria-label="문서 버전 관리" onCancel={e => { e.preventDefault(); close(); }}
      onKeyDown={e => { if (e.key === "Escape") e.stopPropagation(); }}
      className="m-auto w-[min(95vw,58rem)] max-w-full rounded-xl bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-950/40">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate font-semibold">{initial?.file_name ?? "문서 변경 이력"}</h3>
        <button className="button shrink-0" aria-label="문서 관리 닫기" onClick={close}><X size={16} /></button>
      </header>
      <div className="grid gap-4 md:grid-cols-[14rem_minmax(0,1fr)]">
        <aside className="max-h-44 space-y-1 overflow-auto md:max-h-[62vh]" aria-label="문서 변경 이력">
          {initial && <button className="button w-full" disabled={busy} onClick={() => choose()}>
            <FileText size={15} /> {canManage ? "현재 초안" : "선택한 버전"}
          </button>}
          {changed && <p className="text-xs text-slate-600">수정을 저장하거나 취소하면 이력을 열 수 있습니다.</p>}
          {rows.length > 0 && <input type="search" aria-label="이력 검색" className="input w-full text-xs"
            value={search} placeholder="버전, 태그, 내용, 이유 검색" onChange={e => setSearch(e.target.value)} />}
          {rows.length > 0 && !rows.some(row => matchesDocument(row, search)) && <p className="text-xs">일치하는 이력이 없습니다.</p>}
          {rows.filter(row => matchesDocument(row, search)).map(row => (
            <button key={row.id} disabled={busy || changed} aria-pressed={row.id === revision?.id}
              className="grid w-full gap-1 rounded-lg border border-slate-200 p-2 text-left text-xs hover:bg-slate-50 aria-pressed:border-teal-700 aria-pressed:bg-teal-50 disabled:opacity-60"
              onClick={() => choose(row)}>
              <strong className="break-all">{initial ? "" : row.file_name + " · "}문서 v{row.revision_number} · {actions[row.action]}</strong>
              <span>에이전트 v{row.version_number} · {row.actor}</span>
              <span className="text-slate-600">{documentDate(row.created_at)}</span>
              <LabelBadges item={row} />
              {row.note && <span className="line-clamp-2 break-words">{row.note}</span>}
              {row.reason && <span className="line-clamp-2 break-words text-slate-600">이유 · {row.reason}</span>}
            </button>
          ))}
          {!rows.length && <p className="text-sm text-slate-600">아직 저장된 변경 이력이 없습니다.</p>}
        </aside>
        <section className="grid min-w-0 content-start gap-3 text-sm">
          <p className="break-words text-slate-700">{revision ? revision.file_name + " · " + usage[revision.usage_mode] :
            target ? usage[target.usage_mode] : "왼쪽 또는 위 목록에서 확인할 이력을 선택하세요."}</p>
          {current.isError || previous.isError ? <p role="alert">원문을 읽을 수 없습니다. 창을 닫고 다시 열어 주세요.</p>
            : (target && !current.data) || (revision && !previous.data) ? <p role="status">원문을 불러오는 중…</p>
            : text !== undefined && <>
              {revision && <SavedChange revision={revision} rows={rows} agentId={agentId} text={text} />}
              {editable && !revision && <label className="button relative w-fit cursor-pointer focus-within:ring-2">
                <Upload size={15} /> 새 파일로 교체
                <input type="file" className="sr-only" accept=".md,.txt,.markdown" disabled={busy} onChange={async e => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file || (changed && !window.confirm("수정 중인 내용을 파일로 교체할까요?"))) return;
                  setBusy(true);
                  try { setEdited(await readReplacement(file, limits)); setUpload(n => n + 1); setError(""); }
                  catch (err) { setError(err instanceof Error ? err.message : "파일을 읽을 수 없습니다."); }
                  finally { setBusy(false); }
                }} />
              </label>}
              <textarea className="input min-h-48 w-full font-mono text-sm md:min-h-72" aria-label="문서 원문"
                value={text} readOnly={!!revision || !editable || busy} onChange={e => { setEdited(e.target.value); setUpload(0); }} />
              {current.data && <MarkdownChanges upload={upload} filename={target?.file_name} before={current.data.content}
                after={text} restoring={!!revision} onRecord={editable && !same ? () => requestAnimationFrame(() => {
                  noteField.current?.focus();
                  noteField.current?.scrollIntoView({ block: "center" });
                }) : undefined} />}
              {editable && !revision
                ? <DocumentLabels input={input} onChange={setInput} disabled={busy} />
                : (revision ?? target) && <LabelBadges item={(revision ?? target)!} />}
              {editable && <>
                {(changed || (revision && !same)) && <fieldset disabled={busy}
                  className="grid min-w-0 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <legend className="px-1 font-semibold">{revision ? "복원 기록" : "변경 기록"} (선택)</legend>
                  <p className="break-words text-sm font-medium">
                    {latest ? versionName(latest) : target ? "현재 초안" : "삭제 상태"} → 새 버전
                    {(revision ? revision.document_meta?.version_tag : labels.version_tag) &&
                      " · " + (revision ? revision.document_meta?.version_tag : labels.version_tag)}
                    {revision && " (v" + revision.revision_number + "에서 복원)"}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label htmlFor="revision-note">무엇을 바꿨나요?</label>
                    {!note.trim() && <button className="button !py-1 !text-xs" onClick={() => {
                      const changes = markdownChanges(current.data?.content ?? "", text);
                      const paths = [...new Set(changes.map(c => (c.after ?? c.before)!.path))];
                      const from = readLabels(target);
                      const to = revision ? readLabels(revision) : labels;
                      const summary = [
                        revision && "v" + revision.revision_number + "에서 복원",
                        from.version_tag !== to.version_tag &&
                          "태그 " + (from.version_tag || "없음") + " → " + (to.version_tag || "없음"),
                        JSON.stringify(from.keywords) !== JSON.stringify(to.keywords) && "검색 키워드 변경",
                        target && restoreMode && target.usage_mode !== restoreMode &&
                          usage[target.usage_mode] + " → " + usage[restoreMode],
                        changes.length > 0 && "본문 " + changes.length + "곳 변경 · " + paths.slice(0, 3).join(", "),
                      ].filter(Boolean).join(" / ");
                      setNote((summary || "줄바꿈 변경").slice(0, 500));
                    }}>차이에서 요약 넣기</button>}
                  </div>
                  <textarea id="revision-note" ref={noteField} className="input" aria-label="문서 변경 메모" rows={2}
                    placeholder="예: 환불 신청 기한을 7일에서 30일로 연장" maxLength={500}
                    value={note} onChange={e => setNote(e.target.value)} />
                  <label className="grid gap-1">왜 바꿨나요?
                    <textarea className="input" aria-label="변경 이유" rows={2} maxLength={500}
                      placeholder="예: 1월부터 적용되는 고객지원 정책 반영" value={reason}
                      onChange={e => setReason(e.target.value)} />
                  </label>
                </fieldset>}
                <p className="text-xs leading-5 text-slate-600">
                  {revision && restoreMode && "복원 후 용도 · " + usage[restoreMode] + ". "}
                  초안에만 적용됩니다. 심사 중이거나 배포된 버전은 유지됩니다.
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  {changed && <button className="button" disabled={busy} onClick={() => { setEdited(undefined); setInput(defaults); setNote(""); setReason(""); setError(""); }}>수정 취소</button>}
                  <button className="button button-primary" disabled={busy || !text.trim() || (revision ? !!same : !changed)} onClick={save}>
                    {revision ? <RotateCcw size={15} /> : <Save size={15} />}
                    {busy ? "저장 중…" : revision ? same ? "현재 문서와 동일" : "이 문서만 복원" : "새 버전 저장"}
                  </button>
                </div>
              </>}
              {!editable && canManage && <p>시스템 지시문은 설정에서 수정하세요.</p>}
            </>}
          {error && <p className="text-rose-700" role="alert">{error}</p>}
        </section>
      </div>
    </dialog>
  );
}
