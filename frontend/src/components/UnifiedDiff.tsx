import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { diffArrays, diffWordsWithSpace } from "diff";

type Row = {
  old: number | null; next: number | null; sign: "-" | "+" | " ";
  text: string; pair?: string; start: boolean;
};

function lines(text: string) {
  return text.replace(/\r\n?/g, "\n").match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

export function unifiedRows(before: string, after: string): Row[] {
  const a = lines(before);
  const b = lines(after);
  const parts = diffArrays(a, b, { maxEditLength: 2000 }) ?? [
    { removed: true, added: false, value: a }, { removed: false, added: true, value: b },
  ];
  const rows: Row[] = [];
  let old = 0, next = 0;
  parts.forEach((part, index) => {
    const previous = parts[index - 1];
    const following = parts[index + 1];
    const paired = part.removed && following?.added ? following : part.added && previous?.removed ? previous : undefined;
    part.value.forEach((text, i) => rows.push({
      old: part.added ? null : ++old,
      next: part.removed ? null : ++next,
      sign: part.removed ? "-" : part.added ? "+" : " ",
      text, pair: paired?.value[i],
      start: !i && (part.removed || (part.added && !previous?.removed)),
    }));
  });
  return rows;
}

export function visibleRows(rows: Row[], compact: boolean) {
  if (!compact) return rows;
  const result: (Row | { skip: number })[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].sign !== " ") { result.push(rows[i++]); continue; }
    const from = i;
    while (i < rows.length && rows[i].sign === " ") i++;
    const left = from ? 3 : 0, right = i < rows.length ? 3 : 0;
    const skip = i - from - left - right;
    if (skip <= 0) result.push(...rows.slice(from, i));
    else result.push(...rows.slice(from, from + left), { skip }, ...rows.slice(i - right, i));
  }
  return result;
}

function LineText({ row }: { row: Row }) {
  const text = row.text.replace(/\n$/, "");
  if (!row.pair || row.pair.length + text.length > 8000) return <>{text}</>;
  const other = row.pair.replace(/\n$/, "");
  const add = row.sign === "+";
  const diff = diffWordsWithSpace(add ? other : text, add ? text : other, { maxEditLength: 300 });
  if (!diff) return <>{text}</>;
  return <>{diff.map((w, i) => (add ? w.removed : w.added) ? null : w.added || w.removed
    ? <mark className={add ? "bg-emerald-200 text-emerald-950" : "bg-rose-200 text-rose-950"} key={i}>{w.value}</mark>
    : w.value)}</>;
}

const columns = "grid grid-cols-[3.1em_3.1em_1.6em_minmax(0,1fr)] sm:grid-cols-[4em_4em_2em_minmax(0,1fr)]";
const number = "select-none border-r border-black/5 pr-1 text-right text-xs leading-6 text-slate-600 sm:pr-3";

export function UnifiedDiff({ before, after }: { before: string; after: string }) {
  const rows = useMemo(() => unifiedRows(before, after), [before, after]);
  const [compact, setCompact] = useState(false);
  const [current, setCurrent] = useState(-1);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => visibleRows(rows, compact), [rows, compact]);
  const added = rows.filter(r => r.sign === "+").length;
  const deleted = rows.filter(r => r.sign === "-").length;
  const count = rows.filter(r => r.start).length;
  function jump(index: number) {
    const target = (index + count) % count;
    list.current?.querySelectorAll("[data-start]")[target]?.scrollIntoView({ block: "start" });
    setCurrent(target);
  }
  return <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-wrap items-center justify-between gap-2 border-y bg-slate-50 px-3 py-2 text-sm sm:px-6">
      <div className="flex gap-3 tabular-nums">
        <strong className="text-emerald-800">+{added}줄 추가</strong>
        <strong className="text-rose-800">−{deleted}줄 삭제</strong>
      </div>
      <label className="flex min-h-9 cursor-pointer items-center gap-2">
        <input type="checkbox" className="h-4 w-4 accent-teal-700" checked={compact} onChange={e => {
          setCompact(e.target.checked); setCurrent(-1); list.current?.scrollTo(0, 0);
        }}/>변경 주변만 보기
      </label>
    </div>
    <div className={columns + " border-b text-xs leading-7 text-slate-600"}>
      <div className="text-center">이전</div><div className="text-center">이후</div>
      <div className="col-start-4">마크다운 원문</div>
    </div>
    <div ref={list} tabIndex={0} aria-label="전체 문서 차이" role="region"
      className="min-h-0 flex-1 overflow-auto overscroll-contain font-mono text-[13px] leading-6 sm:text-sm sm:leading-6">
      {!count && <p className="p-3 text-slate-600">줄바꿈 형식만 변경되었습니다.</p>}
      {shown.map((row,i) => {
        if ("skip" in row) return <button key={i} className="w-full bg-sky-50 py-2 text-sm text-sky-900 hover:underline"
          onClick={() => { setCompact(false); setCurrent(-1); }}>변경 없는 {row.skip}줄 생략 · 전체 펼치기</button>;
        const shade = row.sign === "+" ? "bg-emerald-50" : row.sign === "-" ? "bg-rose-50" : "";
        return <div key={i} data-start={row.start || undefined} data-sign={row.sign}
          className={columns + " min-h-6 scroll-mt-[4.5rem] " + shade}>
          <span className={number}>{row.old}</span>
          <span className={number}>{row.next}</span>
          <span className="select-none text-center font-bold">{row.sign}</span>
          <div className={"whitespace-pre-wrap break-words pr-2 [overflow-wrap:anywhere] " +
            (/^#{1,6}\s/.test(row.text) ? "font-bold" : "")}>
            <LineText row={row} />
            {!row.text.endsWith("\n") && <span className="ml-2 select-none text-xs text-slate-600">↵ 끝에 줄바꿈 없음</span>}
          </div>
        </div>;
      })}
    </div>
    <div className="flex items-center justify-center gap-4 border-t p-2 text-sm tabular-nums">
      <button className="button" aria-label="이전 변경 구간" disabled={!count} onClick={() => jump(current < 0 ? count - 1 : current - 1)}><ChevronUp size={16}/></button>
      <span role="status">{current < 0 ? "변경 구간 " + count + "곳" : "변경 구간 " + (current+1) + " / " + count}</span>
      <button className="button" aria-label="다음 변경 구간" disabled={!count} onClick={() => jump(current+1)}><ChevronDown size={16}/></button>
    </div>
  </div>;
}
