import type { PromptAsset } from "../types/domain";

export type Labels = { version_tag: string; keywords: string[] };
export type LabelInput = { tag: string; terms: string };
export const blankLabels = { tag: "", terms: "" };

export function readLabels(asset?: Pick<PromptAsset, "document_meta">): Labels {
  return { version_tag: asset?.document_meta?.version_tag ?? "", keywords: asset?.document_meta?.keywords ?? [] };
}

export function labelsFrom(input: LabelInput): Labels {
  const terms = new Map<string, string>();
  for (const term of input.terms.split(/[,，\n]/).map(t => t.trim()).filter(Boolean)) {
    if (!terms.has(term.toLowerCase())) terms.set(term.toLowerCase(), term);
  }
  return { version_tag: input.tag.trim(), keywords: [...terms.values()] };
}

export function matchesDocument(item: Pick<PromptAsset, "file_name" | "document_meta"> & { actor?: string; note?: string; reason?: string; revision_number?: number }, query: string) {
  const labels = readLabels(item);
  const haystack = [item.file_name, item.actor, item.note, item.reason, labels.version_tag, ...labels.keywords].join(" ").normalize().toLowerCase();
  return query.normalize().toLowerCase().trim().split(/\s+/).every(term =>
    haystack.includes(term) || (item.revision_number !== undefined && term === "v" + item.revision_number));
}

export function documentDate(date?: string) {
  if (!date) return "기록 없음";
  const value = new Date(/(Z|[+-]\d\d:\d\d)$/.test(date) ? date : date + "Z");
  return value.toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" });
}

export function DocumentLabels({ input, onChange, disabled }: {
  input: LabelInput; onChange: (input: LabelInput) => void; disabled: boolean;
}) {
  const count = labelsFrom(input).keywords.length;
  return <fieldset disabled={disabled} className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
    <label className="grid min-w-0 gap-1 text-xs font-medium">버전 태그
      <input className="input min-w-0" value={input.tag} maxLength={50} placeholder="예: 2026.12 확정"
        onChange={e => onChange({ ...input, tag: e.target.value })} />
    </label>
    <label className="grid min-w-0 gap-1 text-xs font-medium">검색 키워드 · {count}/20
      <input className="input min-w-0" value={input.terms} placeholder="환불, 결제, 고객지원"
        onChange={e => onChange({ ...input, terms: e.target.value })} />
    </label>
    <p className="text-xs text-slate-600 sm:col-span-2">선택 항목입니다. 키워드는 쉼표로 구분하고 각각 40자까지 입력하세요.</p>
  </fieldset>;
}

export function LabelBadges({ item }: { item: Pick<PromptAsset, "document_meta"> }) {
  const { version_tag, keywords } = readLabels(item);
  if (!version_tag && !keywords.length) return null;
  return <span className="flex min-w-0 flex-wrap gap-1 text-xs">
    {version_tag && <strong className="break-all rounded bg-teal-50 px-2 py-1 text-teal-900">{version_tag}</strong>}
    {keywords.map(term => <span className="break-all rounded bg-slate-100 px-2 py-1 text-slate-700" key={term}>#{term}</span>)}
  </span>;
}
