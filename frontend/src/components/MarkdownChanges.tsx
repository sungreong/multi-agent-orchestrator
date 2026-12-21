import { useDeferredValue, useEffect, useRef, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Code2, Maximize2, Search, X } from "lucide-react";
import { UnifiedDiff } from "./UnifiedDiff";
import { diffArrays, diffWordsWithSpace } from "diff";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import ReactMarkdown from "react-markdown";

const parser = unified().use(remarkParse).use(remarkGfm);
type Block = { path: string; source: string; line: number; kind: string };
type Change = { before?: Block; after?: Block };

function blocks(text: string) {
  const titles: string[] = [];
  return parser.parse(text).children.map(node => {
    const source = text.slice(node.position?.start.offset, node.position?.end.offset);
    if (node.type === "heading") {
      titles.length = node.depth - 1;
      titles.push(source.split("\n")[0].replace(/^#{1,6}\s+/, "").trim());
    }
    return { path: titles.filter(Boolean).join(" › ") || "문서 시작", source,
      line: node.position?.start.line ?? 1, kind: node.type };
  });
}

export function markdownChanges(oldText: string, newText: string): Change[] {
  const before = blocks(oldText.replace(/\r\n?/g, "\n"));
  const after = blocks(newText.replace(/\r\n?/g, "\n"));
  const parts = diffArrays(before, after, {
    comparator: (a, b) => a.source === b.source && a.kind === b.kind,
    maxEditLength: 1500,
  });
  const changes: Change[] = [];
  if (!parts) return [{ before: { path: "문서 전체", source: oldText, line: 1, kind: "raw" },
    after: { path: "문서 전체", source: newText, line: 1, kind: "raw" } }];
  let removed: Block[] = [];
  function flush() {
    for (const block of removed) changes.push({ before: block });
    removed = [];
  }
  for (const part of parts) {
    if (part.removed) removed = part.value;
    else if (part.added) {
      let i = 0;
      for (const block of part.value) {
        const prev = removed[i];
        if (prev && prev.kind === block.kind && (prev.path === block.path || block.kind === "heading")) {
          changes.push({ before: prev, after: block });
          i++;
        } else changes.push({ after: block });
      }
      removed = removed.slice(i);
      flush();
    } else flush();
  }
  flush();
  return changes;
}

function Preview({ block, other, after, raw }: { block: Block; other?: Block; after: boolean; raw: boolean }) {
  const plain = other && block.kind === "paragraph" && !/[*_~`[<>\\]/.test(block.source + other.source);
  const words = plain && block.source.length + other.source.length < 8000
    ? diffWordsWithSpace(after ? other.source : block.source, after ? block.source : other.source,
      { maxEditLength: 500 }) : null;
  return <div className={"min-w-0 rounded-lg p-4 " + (after ? "bg-teal-50" : "bg-rose-50")}>
    <div className="mb-2 text-sm font-semibold">{after ? "변경 후" : "변경 전"} · {block.line}줄</div>
    <div className="markdown-viewer max-h-72 overflow-auto break-words text-base leading-7">
      {raw || block.kind === "raw" || block.kind === "html" || block.kind === "definition"
        ? <pre className="whitespace-pre-wrap break-all">{block.source}</pre>
        : words ? words.map((word, i) => (after ? word.removed : word.added) ? null :
          word.added || word.removed
            ? <mark key={i} className={after ? "bg-teal-200 font-bold" : "bg-rose-200 line-through"}>{word.value}</mark>
            : word.value)
        : <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
          img: ({ alt, src }) => <span>[이미지 · {alt}] {src}</span>,
          a: ({ children, href }) => <span>{children} <span className="underline">{href}</span></span>,
        }}>{block.source}</ReactMarkdown>}
    </div>
  </div>;
}

const filters = ["전체", "수정", "추가", "삭제"] as const;
type Filter = typeof filters[number];
const tone = { 수정: "text-blue-800 bg-blue-50", 추가: "text-teal-800 bg-teal-50", 삭제: "text-rose-800 bg-rose-50" };

export function indexChanges(changes: Change[]) {
  return changes.map(({ before, after }, id) => {
    const kind: keyof typeof tone = !before ? "추가" : !after ? "삭제" : "수정";
    const block = (after ?? before)!;
    const parts = block.path.split(" › ");
    return { id, before, after, kind, path: block.path, title: parts[parts.length - 1], line: block.line,
      search: [before?.path, after?.path, before?.source, after?.source].join(" ").normalize().toLowerCase() };
  });
}

type Entry = ReturnType<typeof indexChanges>[number];

export function filterChanges(items: Entry[], filter: Filter, query: string, checked: Set<number>, unseen: boolean) {
  const terms = query.trim().normalize().toLowerCase().split(/\s+/);
  return items.filter(item => (filter === "전체" || filter === item.kind) &&
    (!unseen || !checked.has(item.id)) && terms.every(t => item.search.includes(t)));
}

function Pair({ item, raw, stacked }: { item: Entry; raw: boolean; stacked?: boolean }) {
  const { before, after } = item;
  return <div className={"grid min-w-0 gap-3 " + (!stacked && before && after ? "lg:grid-cols-2" : "")}>
    {before && <Preview block={before} other={after} raw={raw} after={false} />}
    {after && <Preview block={after} other={before} raw={raw} after />}
  </div>;
}

type Props = { before: string; after: string; restoring: boolean; filename?: string; upload?: number; historyTitle?: string; onRecord?: () => void };

export function MarkdownChanges({ before, after, restoring, filename, upload = 0, historyTitle, onRecord }: Props) {
  const deferred = useDeferredValue(after);
  const items = useMemo(() => before === deferred ? [] : indexChanges(markdownChanges(before, deferred)), [before, deferred]);
  const dialog = useRef<HTMLDialogElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<"full" | "review" | null>(null);
  function showDiff() {
    setView("full");
    dialog.current?.showModal();
  }
  const opened = useRef(0);
  const [raw, setRaw] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [checked, setChecked] = useState(new Set<number>());
  const [selected, select] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("전체");
  const [unseen, setUnseen] = useState(false);
  const reset = () => { setQuery(""); setFilter("전체"); setUnseen(false); select(0); };
  useEffect(() => { setChecked(new Set()); reset(); }, [items]);
  const ready = deferred === after;
  const many = items.length > 3;
  useEffect(() => {
    if (!upload || opened.current === upload || !ready || restoring) return;
    const frame = requestAnimationFrame(() => {
      opened.current = upload;
      if (many) showDiff();
    });
    return () => cancelAnimationFrame(frame);
  }, [upload, many, ready, restoring]);
  const matches = useMemo(() => filterChanges(items, filter, query, checked, unseen), [items, filter, query, checked, unseen]);
  const pos = Math.max(0, matches.findIndex(i => i.id === selected));
  const active = matches[pos];
  const currentRow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (dialog.current?.open) currentRow.current?.scrollIntoView({ block: "nearest" });
  }, [active, matches]);
  if (before === after) return null;
  const label = historyTitle ?? (restoring ? "복원하면 바뀌는 내용" : "저장하면 바뀌는 내용");
  const toggle = <button type="button" className="button !text-xs" aria-pressed={raw} onClick={() => setRaw(!raw)}>
    <Code2 size={16} />{raw ? "읽기 쉽게 보기" : "마크다운 원문 보기"}
  </button>;
  const counts = filters.map(f => f === "전체" ? items.length : items.filter(i => i.kind === f).length);
  return <section aria-label="마크다운 변경 비교" className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><strong>{label}</strong>
        <p className="mt-1 text-sm text-slate-600" role="status">{!ready ? "비교 중…" : items.length
          ? "수정 " + counts[1] + " · 추가 " + counts[2] + " · 삭제 " + counts[3]
          : "빈 줄 또는 줄바꿈 형식만 달라졌습니다."}</p>
      </div>
      <button type="button" ref={openButton} disabled={!ready} className="button"
        onClick={showDiff}><Maximize2 size={16}/> {historyTitle ? "당시 변경 비교" : "전체 문서 비교"}</button>
    </div>
    {!historyTitle && (!many || expanded) && <>
      {items.length > 0 && <div>{toggle}</div>}
      {items.map(item => <article key={item.id} className="min-w-0 space-y-2">
        <div className="break-words text-sm font-medium">{item.kind} · {item.path}</div>
        <Pair item={item} raw={raw} />
      </article>)}
    </>}
    {!historyTitle && many && <button className="button" type="button" onClick={() => setExpanded(!expanded)}>
      {expanded ? "목록 접기" : "변경 내역 모두 펼치기"}</button>}
    <dialog ref={dialog} aria-label="변경 상세 비교" onCancel={e => e.stopPropagation()}
      onClose={() => { setView(null); openButton.current?.focus(); }} onKeyDown={e => e.stopPropagation()}
      className="m-auto h-[min(94dvh,46rem)] max-h-[100dvh] w-[min(96vw,70rem)] max-w-full overflow-hidden rounded-xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/40">
      <div className="flex h-full flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1"><h3 className="text-base font-bold sm:text-xl">{label}</h3>
            <p className="truncate text-sm text-slate-600">{filename}</p></div>
          <div className="order-last flex w-full rounded-lg bg-slate-100 p-1 sm:order-none sm:mr-3 sm:w-auto" role="group" aria-label="비교 방식">
            {(["full", "review"] as const).map(mode => <button key={mode} type="button"
              className="min-h-9 flex-1 whitespace-nowrap rounded-md px-4 text-sm font-medium text-slate-600 aria-pressed:bg-white aria-pressed:text-slate-950 aria-pressed:shadow-sm disabled:opacity-50"
              disabled={mode === "review" && !items.length} aria-pressed={view === mode} onClick={() => setView(mode)}>
              {mode === "full" ? "전체 비교" : "항목별 검토"}
            </button>)}
          </div>
          <button className="button" aria-label="비교 닫기" onClick={() => dialog.current?.close()}><X size={18}/></button>
          {onRecord && <button className="button button-primary !px-2 !text-xs" onClick={() => {
            const el = dialog.current!;
            el.addEventListener("close", onRecord, { once: true });
            el.close();
          }}>변경 기록 작성</button>}
        </header>
        {view === "full" && <UnifiedDiff before={before} after={after} />}
        {view === "review" && <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 pb-3 sm:px-6">
          <div role="group" aria-label="변경 유형" className="flex w-full gap-1 sm:w-auto">
            {filters.map((f,i) => <button key={f} aria-pressed={filter === f}
              className="min-h-10 flex-1 whitespace-nowrap rounded-lg px-1 text-xs font-medium tabular-nums hover:bg-slate-100 aria-pressed:bg-slate-900 aria-pressed:text-white sm:px-4 sm:text-sm"
              onClick={() => { setFilter(f); select(0); }}>{f} {counts[i]}</button>)}
          </div>
          <label className="relative w-full sm:w-72"><Search size={17} className="absolute left-3 top-3 text-slate-500"/>
            <input type="search" aria-label="변경 검색" className="input !pl-10 placeholder:text-slate-500" placeholder="제목이나 변경 전후 문구 검색"
              value={query} onChange={e => { setQuery(e.target.value); select(0); }} /></label>
        </div>
        <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[18rem_minmax(0,1fr)] md:grid-rows-1">
          <aside className="flex min-h-0 flex-col border-r bg-slate-50">
            <div className="flex items-center justify-between gap-2 px-3 text-sm md:px-4 md:py-2">
              <strong className="tabular-nums">검토 {checked.size} / {items.length}</strong>
              <label className="flex min-h-10 cursor-pointer items-center gap-2">
                <input type="checkbox" className="h-4 w-4 accent-teal-700" checked={unseen}
                  onChange={e => { setUnseen(e.target.checked); select(0); }}/>미검토만</label>
            </div>
            <div className="mx-3 mb-2 h-1 overflow-hidden rounded-full bg-slate-200 md:mx-4" aria-hidden="true">
              <div className="h-full bg-teal-700" style={{ width: (checked.size / Math.max(1, items.length)) * 100 + "%" }} />
            </div>
            {active && <select className="input mx-3 mb-1 !w-auto md:hidden" aria-label="변경 항목 선택" value={active.id}
              onChange={e => select(Number(e.target.value))}>
              {matches.map(i => <option key={i.id} value={i.id}>{i.kind} · {i.title} · {i.line}줄</option>)}
            </select>}
            <nav aria-label="변경 목차" className="hidden min-h-0 overflow-auto overscroll-contain px-2 pb-3 md:block">
              {matches.map(i => <button key={i.id} ref={i === active ? currentRow : undefined}
                aria-current={i === active} onClick={() => select(i.id)}
                className="flex min-h-10 w-full items-center gap-2 rounded-lg border border-transparent px-2 text-left text-sm hover:bg-slate-100 aria-[current=true]:border-teal-600 aria-[current=true]:bg-white aria-[current=true]:font-bold">
                <span className={"rounded px-1.5 py-1 text-xs font-medium " + tone[i.kind]}>{i.kind}</span>
                <span className="min-w-0 flex-1 truncate" title={i.path}>{i.title}</span>
                {checked.has(i.id) && <Check aria-label="검토 완료" size={16} className="text-teal-800"/>}
                <span className="text-xs font-normal tabular-nums text-slate-600">{i.line}줄</span>
              </button>)}
            </nav>
          </aside>
          {active ? <div key={active.id} className="min-w-0 overflow-auto overscroll-contain p-3 sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1" aria-live="polite">
                <div className="break-all text-sm text-slate-600">{active.path.split(" › ").slice(0,-1).join(" › ")}</div>
                <h4 className="mt-1 break-words text-lg font-bold sm:text-xl">{active.title}</h4>
              </div>
              {toggle}
            </div>
            <Pair item={active} raw={raw} stacked />
          </div> : <div className="my-auto space-y-3 overflow-auto p-4 text-center">
            <p role="status">{unseen && checked.size === items.length ? "모든 변경을 검토했습니다." : "조건에 맞는 변경이 없습니다."}</p>
            <button className="button" onClick={reset}>전체 변경 보기</button>
          </div>}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t bg-white p-2 sm:px-6 sm:py-4">
          <button className="button !hidden md:!inline-flex" onClick={() => dialog.current?.close()}>문서로 돌아가기</button>
          <div className="flex items-center gap-2 tabular-nums">
            <button className="button !px-2" aria-label="이전 변경" disabled={!pos} onClick={() => select(matches[pos-1].id)}><ChevronLeft size={18}/></button>
            <span className="text-sm" role="status" aria-label="현재 항목">{active ? pos+1 : 0} / {matches.length}</span>
            <button className="button !px-2" aria-label="다음 변경" disabled={pos+1 >= matches.length} onClick={() => select(matches[pos+1].id)}><ChevronRight size={18}/></button>
          </div>
          <button className="button button-primary !px-2" disabled={!active} aria-pressed={!!active && checked.has(active.id)}
            onClick={() => {
              const next = new Set(checked);
              if (next.has(active.id)) next.delete(active.id);
              else {
                next.add(active.id);
                if (unseen) select((matches[pos+1] ?? matches[pos-1])?.id ?? 0);
              }
              setChecked(next);
            }}><Check size={16}/>{active && checked.has(active.id) ? "검토 취소" : "검토 완료"}</button>
        </footer>
        </>}
      </div>
    </dialog>
  </section>;
}
