import { useEffect, useRef } from "react";
import { BookOpen, FileText, X } from "lucide-react";
import type { RagReference } from "../types/domain";

type Props = {
  panel: { messageLabel: string; references: RagReference[] };
  onClose: () => void;
};

export function DocumentReferencesPanel({ panel, onClose }: Props) {
  const groups = groupReferences(panel.references);
  return (
    <div className="space-y-4">
      <div className="border-b border-slate-200 pb-3">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-950">
              <BookOpen size={15} /> 참고 문서
            </div>
            <div className="mt-1 truncate text-xs text-slate-500">
              {panel.messageLabel} · 근거 {panel.references.length}개
            </div>
          </div>
          <button className="button h-8 w-8 p-0" onClick={onClose} title="닫기">
            <X size={14} />
          </button>
        </div>
      </div>
      {groups.map((group) => (
        <section key={group.key} className="space-y-2">
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-slate-900">
                <FileText size={14} />
                <span className="truncate">{group.fileName}</span>
              </div>
              {group.agentName ? <div className="mt-1 truncate text-xs text-slate-500">{group.agentName}</div> : null}
            </div>
            <span className="shrink-0 text-xs text-slate-400">{group.references.length}</span>
          </div>
          <div className="space-y-2">
            {group.references.map((reference) => (
              <ReferenceCard key={referenceKey(reference)} reference={reference} />
            ))}
          </div>
        </section>
      ))}
      {!panel.references.length ? (
        <div className="border border-dashed border-slate-300 bg-white px-3 py-6 text-center text-sm text-slate-500" style={{ borderRadius: 8 }}>
          표시할 참고 근거가 없습니다.
        </div>
      ) : null}
    </div>
  );
}

function ReferenceCard({ reference }: { reference: RagReference }) {
  const isGrep = reference.reference_type === "grep" || reference.tool_type === "grep";
  const comparison = isGrep && reference.matched_keywords?.includes("버전 비교") && !reference.start_line;
  const firstHit = useRef<HTMLElement>(null);
  const hits = new Set(reference.matched_lines?.map(item => item.line));
  const first = reference.matched_lines?.[0]?.line;
  useEffect(() => {
    const hit = firstHit.current;
    if (hit?.parentElement) hit.parentElement.scrollTop = Math.max(0, hit.offsetTop - 48);
  }, [reference]);
  const truncated = reference.content_truncated || reference.content.endsWith("...[truncated]");
  return (
    <article className="border border-slate-200 bg-white p-3 text-sm" style={{ borderRadius: 8 }}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span>{comparison ? "변경 내역" : isGrep ? formatLineRange(reference) : `문단 ${(reference.chunk_index ?? 0) + 1}`}</span>
          <span className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px]" style={{ borderRadius: 999 }}>
            {isGrep ? "Grep" : "RAG"}
          </span>
          {truncated ? <span className="text-amber-700">일부 잘림</span> : null}
        </div>
        <span>{isGrep ? keywordLabel(reference) : formatScore(reference.score ?? 0)}</span>
      </div>
      {isGrep && reference.heading_path?.length ? (
        <div className="mb-2 truncate text-xs text-slate-500">{reference.heading_path.join(" › ")}</div>
      ) : null}
      <div tabIndex={0} aria-label={reference.file_name + " 원문 발췌"}
        className="relative max-h-64 overflow-y-auto whitespace-pre-wrap break-words leading-6 text-slate-700">
        {comparison ? reference.content.split("\n").map((line, i) => (
          <span key={i} className={"block min-h-6 px-1 font-mono text-xs leading-6 " + (
            line.startsWith("+") ? "bg-emerald-50 text-emerald-900" :
            line.startsWith("-") ? "bg-rose-50 text-rose-900" :
            line.startsWith("@@") ? "bg-sky-50 text-sky-900" : "")}>{line}</span>
        )) : isGrep && reference.start_line ? reference.content.split("\n").map((text, i) => {
          const n = (reference.start_line ?? 1) + i;
          const body = <><span className="mr-2 inline-block select-none font-mono text-xs text-slate-600">{n}</span>{text}</>;
          return hits.has(n)
            ? <mark key={n} ref={first === n ? firstHit : undefined} className="block bg-amber-100 text-slate-950">{body}</mark>
            : <span className="block" key={n}>{body}</span>;
        }) : reference.content}
      </div>
      {truncated && reference.matched_lines?.map(line => (
        <mark key={line.line} className="mt-1 block break-words bg-amber-100">{line.line}줄 · {line.text}</mark>
      ))}
    </article>
  );
}

function groupReferences(references: RagReference[]) {
  const groups = new Map<string, { key: string; fileName: string; agentName: string; references: RagReference[] }>();
  references.forEach((reference) => {
    const key = `${reference.agent_version_id ?? ""}:${reference.prompt_asset_id}`;
    const current = groups.get(key) ?? {
      key,
      fileName: reference.file_name,
      agentName: reference.agent_name ?? "",
      references: [],
    };
    current.references.push(reference);
    groups.set(key, current);
  });
  return [...groups.values()];
}

function referenceKey(reference: RagReference) {
  return [
    reference.prompt_asset_id,
    reference.tool_id ?? "",
    reference.chunk_index ?? 0,
    reference.start_line ?? 0,
    reference.end_line ?? 0,
    reference.content.slice(0, 32),
  ].join(":");
}

function formatLineRange(reference: RagReference) {
  if (!reference.start_line) return "원문";
  if (!reference.end_line || reference.end_line === reference.start_line) return `${reference.start_line}줄`;
  return `${reference.start_line}–${reference.end_line}줄`;
}

function keywordLabel(reference: RagReference) {
  const keywords = reference.matched_keywords ?? [];
  return keywords.length ? keywords.slice(0, 3).join(", ") : "원문";
}

function formatScore(score: number) {
  if (!Number.isFinite(score) || score <= 0) return "";
  return `유사도 ${Math.round(score * 100)}%`;
}
