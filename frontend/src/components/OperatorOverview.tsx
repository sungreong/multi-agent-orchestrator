import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { getAdminDashboard } from "../api/endpoints";

export function OperatorOverview() {
  const [days, setDays] = useState(7);
  const query = useQuery({
    queryKey: ["operations-overview", days],
    queryFn: () => getAdminDashboard({ since_days: days, bucket: "day" }),
    refetchInterval: 30000,
  });
  const summary = query.data?.summary;
  return <section className="grid min-w-0 gap-4">
    <div className="flex items-center justify-between">
      <h2 className="font-semibold">에이전트 실행 현황</h2>
      <select className="input max-w-40" aria-label="집계 기간" value={days} onChange={e => setDays(Number(e.target.value))}>
        {[1, 7, 30].map(n => <option key={n} value={n}>최근 {n}일</option>)}
      </select>
    </div>
    {query.isPending && <p role="status">실행 현황을 불러오는 중…</p>}
    {query.isError && <p role="alert">실행 현황을 불러오지 못했습니다. <button className="button" onClick={() => void query.refetch()}>다시 시도</button></p>}
    {summary && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Object.entries({ "전체 실행": summary.total_runs, 완료: summary.completed_runs, 실패: summary.failed_runs, 차단: summary.blocked_runs })
        .map(([label, value]) => <div key={label} className="panel p-4">
          <p className="text-sm text-slate-600">{label}</p>
          <strong className="text-2xl tabular-nums">{value.toLocaleString()}</strong>
        </div>)}
    </div>}
    {query.data && (query.data.agent_usage.length ? <div className="panel overflow-x-auto">
      <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
        <thead className="bg-slate-50"><tr><th className="p-3 text-left">에이전트</th>
          {["실행", "실패", "차단", "평균 응답 시간"].map(t => <th key={t} className="p-3">{t}</th>)}</tr></thead>
        <tbody>{query.data.agent_usage.map(a => <tr key={a.agent_id} className="border-t">
          <th className="p-3 text-left">{a.agent_name}</th>
          {[a.total_runs, a.failed_runs, a.blocked_runs, Math.round(a.avg_latency_ms) + " ms"].map((n,i) => <td key={i} className="p-3">{n}</td>)}
        </tr>)}</tbody>
      </table></div> : <p className="text-sm text-slate-600">선택한 기간에 실행 기록이 없습니다.</p>)}
  </section>;
}
