import { RotateCcw } from "lucide-react";
import { allowedOrders, assigneeKey, orders, periods, type Area, type Filters, type Order } from "../pages/boardFilters";
import { categories, priorities, type Ticket } from "../pages/requestBoard";

export function RequestFilters({ area, rows, filters: f, change, reset }: {
  area: Area; rows: Ticket[]; filters: Filters; change: (patch: Partial<Filters>) => void; reset: () => void;
}) {
  const people = new Map(rows.filter(t => t.assignee).map(t => [assigneeKey(t), t.assignee]));
  const admin = area === "admin";
  const range = f.period === "range";
  return <div className="grid gap-2">
    <div className="grid grid-cols-2 items-end gap-2 md:flex md:flex-wrap">
      <label className="grid gap-1 text-xs text-slate-600">정렬
        <select className="input" aria-label="게시판 정렬" value={f.order} onChange={e => change({order: e.target.value as Order})}>
          {allowedOrders(area).map(key => <option key={key} value={key}>{orders[key]}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-slate-600">등록 기간
        <select className="input" value={f.period} onChange={e => change({period: e.target.value as Filters["period"]})}>
          {Object.entries(periods).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {area !== "received" && <label className="grid gap-1 text-xs text-slate-600">요청 유형
        <select className="input" value={f.category} onChange={e => change({category: e.target.value})}>
          <option value="">모든 유형</option>
          {Object.entries(categories).filter(([k]) => k !== "question" || admin || area === "mine")
            .map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>}
      <label className="grid min-w-0 gap-1 text-xs text-slate-600">담당자
        <select className="input md:max-w-48" value={f.assignee} disabled={f.mine} onChange={e => change({assignee: e.target.value})}>
          <option value="">{f.mine ? "내 담당" : "모든 담당자"}</option>
          <option value="unassigned">담당 미지정</option>
          {f.assignee && f.assignee !== "unassigned" && !people.has(f.assignee) && <option value={f.assignee}>이전 담당자</option>}
          {[...people.entries()].map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      {admin && <label className="grid gap-1 text-xs text-slate-600">우선순위
        <select className="input" value={f.priority} onChange={e => change({priority: e.target.value})}>
          <option value="">전체 등급</option>
          {Object.entries(priorities).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>}
      {admin && <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={f.mine}
        onChange={e => change({mine: e.target.checked, assignee: ""})}/>내 담당만</label>}
      <button className="button md:ml-auto" onClick={reset}><RotateCcw size={14}/>초기화</button>
    </div>
    {range && <div className="flex flex-wrap items-center gap-2">
      <input className="input max-w-44" type="date" aria-label="등록 시작일" value={f.start} max={f.end} onChange={e => change({start: e.target.value})}/>
      <input className="input max-w-44" type="date" aria-label="등록 종료일" value={f.end} min={f.start} onChange={e => change({end: e.target.value})}/>
      {f.start && f.end && f.start > f.end && <span role="alert" className="text-sm text-red-700">종료일을 시작일 이후로 지정하세요.</span>}
    </div>}
  </div>;
}
