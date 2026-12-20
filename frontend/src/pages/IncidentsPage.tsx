import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { apiFetch } from "../api/client";
import { useAuthStore } from "../stores/authStore";
import { IncidentActions } from "../components/IncidentActions";
import { actions, categories, firstResponse, priorities, states, useIssues, type Detail, type Priority } from "./incidents";
import { date } from "./requestBoard";

function PriorityTag({ level }: { level: Priority }) {
  const colors = { P1: "bg-red-100 text-red-900", P2: "bg-orange-100 text-orange-900",
    P3: "bg-indigo-50 text-indigo-800", P4: "bg-slate-100 text-slate-700" };
  return <span className={"inline-flex shrink-0 rounded-md px-2 py-1 text-xs font-semibold " + colors[level]}>
    {level} {priorities[level]}
  </span>;
}

export default function IncidentsPage({ admin = false }: { admin?: boolean }) {
  const user = useAuthStore(s => s.user);
  const client = useQueryClient();
  const query = useIssues();
  const [scope, setScope] = useState("all");
  const [status, setStatus] = useState("");
  const [level, setLevel] = useState("");
  const [type, setType] = useState("");
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState(false);
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get("id"));
  const rows = (query.data ?? []).filter(i => (admin || i.reported || i.received)
    && (scope === "all" || (scope === "mine" ? i.reported : scope === "assigned" ? i.assigned : i.received))
    && (!level || i.priority === level) && (!type || i.category === type)
    && [i.agent_name, i.id, i.title, i.assignee].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  if (recent) rows.sort((a,b) => b.created_at.localeCompare(a.created_at));
  const visible = rows.filter(i => !status || status === i.status);
  const item = visible.find(i => i.id === selected) ?? visible[0];
  const detail = useQuery({ queryKey: ["incident", item?.id, user?.id, item?.notice_revision],
    enabled: !!item, queryFn: () => apiFetch<Detail>("/api/incidents/" + item.id) });
  const issue = detail.data;
  useEffect(() => {
    if (!item?.unread || !issue || document.hidden || item.notice_revision !== issue.notice_revision) return;
    void apiFetch("/api/incidents/" + issue.id + "/seen/" + issue.notice_revision, { method: "PUT" })
      .then(() => client.invalidateQueries({queryKey: ["incidents"]})).catch(() => undefined);
  }, [selected, issue, item?.notice_revision, item?.unread, client]);
  return <section className="mx-auto grid max-w-7xl grid-cols-1 gap-4">
    <header className="flex items-start justify-between gap-3">
      <div><h1 className="text-xl font-semibold">{admin ? "운영 이슈 관리" : "운영 이슈"}</h1>
        <p className="mt-1 text-sm text-slate-600">{admin ? "기본 정렬은 미종료 이슈를 우선순위가 높은 순으로, 같은 등급에서는 먼저 접수된 순으로 표시합니다." :
          "채팅 답변 또는 Hub에서 신고하세요. 신고한 이슈와 내 에이전트에 접수된 이슈를 확인할 수 있습니다."}</p>
      </div>
      <button className="button" aria-label="이슈 새로고침" onClick={() => { void query.refetch(); if (item) void detail.refetch(); }}><RefreshCw size={16}/></button>
    </header>
    <div className="flex flex-wrap gap-2">
      {["", ...Object.keys(states)].map(k => <button key={k} className={"button " + (status === k ? "button-primary" : "")}
        aria-pressed={status === k} onClick={() => setStatus(k)}>
        {k ? states[k as keyof typeof states] : "전체"} {rows.filter(i => !k || i.status === k).length}
      </button>)}
    </div>
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <select aria-label="조회 범위" className="input" value={scope} onChange={e => setScope(e.target.value)}>
        <option value="all">전체 이슈</option>
        {admin && <option value="assigned">내 담당만</option>}
        <option value="mine">내가 신고한 이슈</option><option value="received">내 에이전트 이슈</option>
      </select>
      <select aria-label="우선순위 필터" className="input" value={level} onChange={e => setLevel(e.target.value)}>
        <option value="">전체 우선순위</option>
        {Object.entries(priorities).map(([k,v]) => <option key={k} value={k}>{k} {v}</option>)}
      </select>
      <select aria-label="이슈 유형 필터" className="input" value={type} onChange={e => setType(e.target.value)}>
        <option value="">전체 유형</option>
        {Object.entries(categories).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <select aria-label="이슈 정렬" className="input" value={recent ? "recent" : "priority"} onChange={e => setRecent(e.target.value === "recent")}>
        <option value="priority">우선순위순</option><option value="recent">최신 접수순</option>
      </select>
    </div>
    {query.isError && <p role="alert">이슈 목록을 불러오지 못했습니다.</p>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(17rem,0.85fr)_minmax(0,1.6fr)]">
      <div className="panel grid min-w-0 grid-cols-1 gap-2 p-3">
        <input type="search" aria-label="이슈 검색" className="input" value={search} placeholder="제목, 번호, 에이전트, 담당자" onChange={e => setSearch(e.target.value)}/>
        <div className="grid max-h-[35dvh] grid-cols-1 gap-2 overflow-auto lg:max-h-[65dvh]">
          {visible.map(i => <button key={i.id} aria-pressed={i.id === item.id} className="grid gap-2 rounded-lg border border-slate-200 p-3 text-left text-sm aria-pressed:border-indigo-500 aria-pressed:bg-indigo-50/40"
            onClick={() => { setSelected(i.id); history.replaceState(null, "", location.pathname + "?id=" + i.id); }}>
            <span className="flex flex-wrap items-center gap-2"><PriorityTag level={i.priority}/>{states[i.status]}
              {i.unread && <span className="text-xs font-semibold text-indigo-700">새 소식</span>}</span>
            <strong className="break-all">{i.title}</strong>
            <span className="break-words text-xs text-slate-600">{i.agent_name} v{i.version_number} · {categories[i.category]}</span>
            <span className="text-xs text-slate-500">{i.assignee ?? "미배정"} · {date(i.created_at)}</span>
          </button>)}
          {!visible.length && <p className="p-3 text-sm">{query.isPending ? "불러오는 중…" : "해당 이슈가 없습니다."}</p>}
        </div>
      </div>
      {item && detail.isError && <p role="alert">상세 정보를 불러오지 못했습니다.</p>}
      {issue && item && <article className="panel grid min-w-0 grid-cols-1 gap-4 break-words p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2"><PriorityTag level={issue.priority}/>
          {states[issue.status]} · #{issue.id.slice(0,8)} · {categories[issue.category]}</div>
        <h2 className="text-lg font-semibold">{issue.title}</h2>
        <div className="grid gap-1 rounded-lg bg-slate-50 p-3">
          <strong>{issue.agent_name} v{issue.version_number}</strong>
          <span>신고자 {issue.reporter} · 담당 {issue.assignee ?? "미배정"}</span>
          <span>발생 {date(issue.occurred_at)} · 접수 {date(issue.created_at)}</span>
          <span>최초 대응 {firstResponse(issue)}</span>
        </div>
        <p className="whitespace-pre-wrap">{issue.description}</p>
        <p><strong>영향 범위</strong> {issue.impact}</p>
        {issue.evidence.run_id && <details className="rounded-lg border border-slate-200 p-3">
          <summary className="cursor-pointer font-medium">실행 정보 · {issue.evidence.consent ? "질문과 답변 공유됨" : "대화 원문 미첨부"}</summary>
          <div className="mt-3 grid gap-2">
            <span>실행 ID {issue.evidence.run_id}</span>
            <span>{issue.evidence.model} · {issue.evidence.status} · {issue.evidence.duration_ms == null ? "시간 미기록" : issue.evidence.duration_ms + "ms"}</span>
            <span>도구 {issue.evidence.tools?.join(", ") || "호출 기록 없음"}</span>
            <span>오류 코드 {issue.evidence.errors?.join(", ") || "기록 없음"}</span>
            {issue.evidence.consent && <div className="max-h-72 overflow-auto whitespace-pre-wrap">
              <strong>질문</strong><p>{issue.evidence.question}</p><strong>전체 답변</strong><p>{issue.evidence.answer}</p>
              {issue.evidence.trace?.map((step,i) => <p key={i}>{step.step} · {step.status} {step.latency_ms != null && step.latency_ms + "ms"}</p>)}
            </div>}
          </div>
        </details>}
        <IncidentActions key={issue.id + issue.status} admin={admin} issue={issue}/>
        <h3 className="font-semibold">처리 이력</h3>
        {[...issue.events].reverse().map((e,i) => <div key={i} className={"border-l-2 pl-3 " + (e.action === "internal" || e.action === "team" ? "border-amber-400 bg-amber-50 p-2" : "border-indigo-300")}>
          <strong>{actions[e.action]} {e.before && e.before + " → " + e.after}{e.assignee && e.assignee !== e.actor && " → " + e.assignee}</strong>
          <span className="ml-2 text-xs text-slate-600">{e.actor} · {date(e.at)}</span>
          {e.cause && <><p>원인 · {e.cause}</p><p>검증 · {e.verification}</p><p>{e.release ? "해결 버전 v" + e.release.number : "배포 없이 조치"}</p></>}
          <p className="whitespace-pre-wrap">{e.note}</p>
        </div>)}
        <p className="text-xs text-slate-600">신고 접수 · {issue.reporter} · {date(issue.created_at)}</p>
      </article>}
    </div>
  </section>;
}
