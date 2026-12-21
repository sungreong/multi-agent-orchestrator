import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, RefreshCw } from "lucide-react";
import { apiFetch } from "../api/client";
import { listAssignees, listHubAgents } from "../api/endpoints";
import { useAuthStore } from "../stores/authStore";

import { RequestFilters } from "../components/RequestFilters";
import { boardRows, defaults, loadFilters, orderHint, type Area, type Filters } from "./boardFilters";
import { BoardDiscussion } from "../components/BoardDiscussion";
import { actions, boardPath, categories, priorities, date, initialScope, labels, scopes, useBoardNotices,
  type Action, type Scope, type Status, type Ticket } from "./requestBoard";

function StatusTag({ status }: { status: Status }) {
  const color = { open: "bg-amber-50 text-amber-800", working: "bg-indigo-50 text-indigo-800",
    done: "bg-emerald-50 text-emerald-800", rejected: "bg-rose-50 text-rose-800" };
  return <span className={"shrink-0 rounded-md px-2 py-1 text-xs font-semibold " + color[status]}>{labels[status]}</span>;
}

export default function DevelopmentRequestsPage({ admin }: { admin: boolean }) {
  const userId = useAuthStore(state => state.user?.id);
  const [scope, setScope] = useState<Scope>(() => admin ? "public" : initialScope(location.search));
  const area = admin ? "admin" : scope;
  const filterKey = (target: Area) => "board-filters:v1:" + userId + ":" + target;
  const [filters, setFilters] = useState(() => location.search.includes("post=")
    ? defaults : loadFilters(filterKey(area), area));
  const status = filters.status;
  const notices = useBoardNotices();
  const client = useQueryClient();
  const shared = !admin && (scope === "public" || scope === "watch");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(() => new URLSearchParams(location.search).get("post") ?? "");
  function change(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    setPicked("");
    if (location.search.includes("post=")) {
      history.replaceState(null, "", location.pathname + "?scope=" + scope);
    }
    try { localStorage.setItem(filterKey(area), JSON.stringify(next)); } catch { /* Keep the in-memory filters. */ }
  }
  function switchScope(next: Scope, id = "") {
    setScope(next);
    setPicked(id);
    setSearch("");
    setFilters(id ? defaults : loadFilters(filterKey(next), next));
    history.replaceState(null, "", location.pathname + (next === "public" ? "" : "?scope=" + next));
  }
  const [noticeError, setNoticeError] = useState("");
  const query = useQuery({
    queryKey: ["development-requests", boardPath(scope, admin), userId],
    queryFn: () => apiFetch<Ticket[]>(boardPath(scope, admin)),
    refetchInterval: 30000, refetchOnWindowFocus: true,
  });
  const all = (query.data ?? []).filter(t => scope !== "watch" || t.watching);
  const { filtered, visible } = boardRows(all, filters, search, userId);
  const viewed = shared && picked ? all.find(row => row.id === picked) : undefined;
  useEffect(() => {
    if (!viewed || viewed.viewed) return;
    void apiFetch("/api/request-board/" + viewed.id + "/view", { method: "PUT" })
      .then(() => client.invalidateQueries({ queryKey: ["development-requests", "/api/request-board", userId] }))
      .catch(() => { /* Reading a post does not require recording the view. */ });
  }, [viewed?.id, viewed?.viewed, client, userId]);
  const ticket = visible.find(t => t.id === picked) ?? visible[0];
  return <section className="mx-auto grid max-w-7xl grid-cols-1 gap-4">
    <header className="flex items-start justify-between gap-2">
      <div><h1 className="text-xl font-semibold">{admin ? "개발 요청 관리" : "공동 개발 게시판"}</h1>
        <p className="mt-1 text-sm text-slate-600">{admin
          ? "담당자와 진행 상황을 관리합니다. 처리 메모는 요청자에게도 보입니다."
          : "공개 요청에 공감하거나 의견을 남기세요. 내 요청에서 비공개 문의도 확인할 수 있습니다."}</p></div>
      <button className="button" aria-label="새로고침" onClick={() => void query.refetch()}><RefreshCw size={16}/></button>
    </header>
    {!admin && <>
      {!!notices.data?.length && <div className="grid gap-1 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm">
        <strong>새 알림 {notices.data.length}건</strong>
        <div className="max-h-32 overflow-auto">{notices.data.map(n => <button key={n.id}
          className="block w-full truncate py-1.5 text-left text-indigo-900 hover:underline" onClick={async () => {
            switchScope(n.scope, n.id);
            setNoticeError("");
            try { await apiFetch("/api/request-board/" + n.id + "/seen/" + n.revision, { method: "PUT" }); }
            catch { setNoticeError("알림이 변경됐습니다. 목록을 확인하세요."); }
            void client.invalidateQueries({ queryKey: ["development-requests"] });
          }}>{scopes[n.scope]} · {labels[n.status]} · {n.title}</button>)}</div>
      </div>}
      {noticeError && <p role="status">{noticeError}</p>}
      <nav aria-label="요청 범위" className="flex flex-wrap gap-2 border-b border-slate-200">
        {(Object.keys(scopes) as Scope[]).map(key => <button key={key} aria-pressed={scope === key}
          className="min-h-11 border-b-2 border-transparent px-2 text-sm text-slate-600 aria-pressed:border-indigo-700 aria-pressed:font-semibold aria-pressed:text-indigo-800"
          onClick={() => switchScope(key)}>{scopes[key]}</button>)}
      </nav>
    </>}
    <div className="flex flex-wrap items-center gap-2">
      {["all", ...Object.keys(labels)].map(k => <button key={k} aria-pressed={status === k}
        className={"button " + (status === k ? "button-primary" : "")} onClick={() => change({status: k})}>
        {k === "all" ? "전체" : labels[k as Status]} {filtered.filter(t => k === "all" || k === t.status).length}
      </button>)}
      <span className="ml-auto text-sm text-slate-600" role="status">{visible.length}건 표시</span>
    </div>
    <RequestFilters area={area} rows={all} filters={filters} change={change}
      reset={() => { setSearch(""); change(defaults); }} />
    {query.isError && <p role="alert">요청을 불러오지 못했습니다. 새로고침해 주세요.</p>}
    {query.isPending ? <p role="status">불러오는 중…</p> : !query.isError && <div className="grid items-start gap-4 lg:grid-cols-[minmax(16rem,0.85fr)_minmax(0,1.6fr)]">
      <div className="panel grid min-w-0 grid-cols-1 gap-2 p-3">
        <input type="search" className="input w-full" aria-label="개발 요청 검색" placeholder={shared ? "제목, 공개 요약, 작성자 검색" : "제목, 에이전트, 담당자 검색"}
          value={search} onChange={e => setSearch(e.target.value)}/>
        <div className="grid max-h-[32dvh] grid-cols-1 gap-2 overflow-y-auto lg:max-h-[65dvh]">
          {visible.map(t => <button key={t.id} aria-pressed={ticket?.id === t.id} onClick={() => {
            setPicked(t.id);
            if (shared) history.replaceState(null, "", location.pathname + "?scope=" + scope + "&post=" + t.id);
          }}
            className="grid gap-2 rounded-lg border border-slate-200 p-3 text-left hover:bg-slate-50 aria-pressed:border-indigo-500 aria-pressed:bg-indigo-50/40">
            <span className="flex items-center justify-between gap-1 text-xs text-slate-600"><StatusTag status={t.status}/>{orderHint(t, filters.order)}</span>
            <span className="flex flex-wrap gap-2 text-xs text-slate-600">
              {categories[t.category]}
              {admin && <strong className={t.priority === "urgent" ? "text-red-700" : ""}>{priorities[t.priority ?? "normal"]}</strong>}
              {admin && t.assignee && <span>담당 {t.assignee}</span>}
            </span>
            <strong className="break-all text-sm">{t.title}</strong>
            <span className="break-all text-xs text-slate-600">{shared ? (t.own ? "내 글" : t.requester) + " · 공감 " + t.likes + " · 댓글 " + t.comments + " · 조회 " + t.views :
              (t.recipient_id ? "문의" : t.public_summary ? "공개" : "비공개") + " · " + t.agent_name + " v" + t.version_number}</span>
          </button>)}
          {!visible.length && <p className="p-4 text-sm">해당 요청이 없습니다.</p>}
        </div>
      </div>
      {ticket ? <article className="panel grid min-w-0 grid-cols-1 gap-4 p-4">
        <div className="flex flex-wrap items-center gap-2"><StatusTag status={ticket.status}/>
          <span className="text-sm text-slate-600">#{ticket.id.slice(0, 8)} · {shared ? "공개 요청" : ticket.agent_name + " v" + ticket.version_number}
            {ticket.recipient_id && " · 비공개 문의"}</span>
        </div>
        <h2 className="break-all text-lg font-semibold">{ticket.title}</h2>
        <div className="text-xs text-slate-600">{categories[ticket.category]}
          {ticket.public_summary && <span> · 공감 {ticket.likes} · 댓글 {ticket.comments} · 조회 {ticket.views}</span>}
        </div>
        <p className="break-words text-sm">요청자 {ticket.requester} · {date(ticket.created_at)} 접수 · 담당 {ticket.assignee ?? "미지정"}</p>
        {(ticket.progress != null || ticket.due_date || ticket.release) && <div className="grid gap-2 text-sm">
          {ticket.progress != null && <label className="flex items-center gap-3">진행률 {ticket.progress}%
            <progress className="h-2 min-w-0 flex-1 accent-indigo-600" max={100} value={ticket.progress}/></label>}
          {ticket.due_date && <span>예정일 {ticket.due_date}</span>}
          {ticket.release && <span>연결된 배포 버전 · {ticket.release}</span>}
        </div>}
        {ticket.public_summary && <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm">{ticket.public_summary}</p>}
        {!shared && <details open className="rounded-lg bg-slate-50 p-3" key={ticket.id}>
          <summary className="cursor-pointer text-sm font-semibold">요청 내용</summary>
          <div className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-6">{ticket.body}</div>
        </details>}
        {admin && <Manage key={ticket.id + ticket.status} ticket={ticket}/>}
        {ticket.public_summary && <BoardDiscussion key={"public" + ticket.id} ticket={ticket}/>}
        {!admin && scope === "received" && ticket.recipient_id === userId &&
          ["working", "open"].includes(ticket.status) && <BoardDiscussion key={"reply" + ticket.id} ticket={ticket} reply/>}
        {!shared && <><h3 className="font-semibold">처리 이력</h3>
        {[...(ticket.events ?? [])].reverse().map((event, i) => <div key={ticket.revision - i} className="border-l-2 border-indigo-300 pl-3 text-sm">
          <strong>{actions[event.action]}{event.action === "assign" && " · " + event.assignee}</strong>
          <span className="ml-2 text-xs text-slate-600">{event.actor} · {date(event.at)}</span>
          <p className="whitespace-pre-wrap break-words">{event.note}</p>
        </div>)}
        <div className="text-sm text-slate-600">접수 · {ticket.requester} · {date(ticket.created_at)}</div></>}
      </article> : <div className="panel grid justify-items-center gap-3 p-10 text-center text-sm">
        <ClipboardList size={26}/>{scope === "received" ? "제작한 에이전트에 접수된 문의가 없습니다." : scope === "watch" ? "공개 요청에서 관심 등록을 눌러 보세요." : admin || all.length ? "검색어나 필터를 변경해 보세요." : <a href="/studio" className="underline">제작·배포 관리에서 초안을 열고 개발 요청서를 작성하세요.</a>}
      </div>}
    </div>}
  </section>;
}

function Manage({ ticket }: { ticket: Ticket }) {
  const client = useQueryClient();
  const [progress, setProgress] = useState(Math.min(99, ticket.progress ?? 0));
  const [due, setDue] = useState(ticket.due_date ?? "");
  const [release, setRelease] = useState("");
  const { data: versions = [] } = useQuery({ queryKey: ["board-hub-versions"], queryFn: listHubAgents,
    enabled: !ticket.recipient_id && ["working", "done"].includes(ticket.status) });
  const [priority, setPriority] = useState(ticket.priority ?? "normal");
  const [person, setPerson] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const closed = ticket.status === "done" || ticket.status === "rejected";
  const { data: users = [] } = useQuery({ queryKey: ["assignees"], queryFn: listAssignees, enabled: !closed });
  async function update(action: Action) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/admin/development-requests/" + ticket.id, {
        method: "PATCH", body: JSON.stringify({ action, revision: ticket.revision, note: action === "priority" ? "" : note,
          priority: action === "priority" ? priority : undefined,
          progress: action === "plan" ? progress : undefined,
          due_date: action === "plan" && due ? due : undefined,
          release_id: action === "complete" || action === "link" ? release || undefined : undefined,
          assignee_id: action === "assign" ? person : undefined }),
      });
      if (action !== "priority") setNote("");
      setPerson("");
      setRelease("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장하지 못했습니다.");
    } finally {
      await client.invalidateQueries({ queryKey: ["development-requests"] });
      setBusy(false);
    }
  }
  function button(action: Action, disabled = false) {
    return <button className={"button " + (["start", "complete"].includes(action) ? "button-primary" : "")}
      disabled={disabled} onClick={() => update(action)}>{actions[action]}</button>;
  }
  return <fieldset disabled={busy} className="grid min-w-0 gap-2 border-y border-slate-200 py-3">
    {!closed && <div className="flex flex-wrap gap-2">
      <select className="input min-w-0 flex-1" aria-label="개발 요청 담당자" value={person} onChange={e => setPerson(e.target.value)}>
        <option value="">담당자 선택</option>
        {users.map(u =>
          <option key={u.id} value={u.id}>{u.display_name} · {u.role === "operator" ? "운영자" : "관리자"}</option>)}
      </select>{button("assign", !person || person === ticket.assignee_id)}
    </div>}
    {!closed && <div className="flex flex-wrap gap-2">
      <select className="input min-w-0 flex-1" aria-label="요청 우선순위" value={priority}
        onChange={e => setPriority(e.target.value as keyof typeof priorities)}>
        {Object.entries(priorities).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      {button("priority", ticket.priority === priority)}
    </div>}
    {!ticket.recipient_id && ticket.status === "working" && <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-sm">진행률 (%)<input className="input w-24" type="number" min={0} max={99}
        value={progress} onChange={e => setProgress(Number(e.target.value))}/></label>
      <label className="grid gap-1 text-sm">개발 예정일<input className="input" type="date" value={due} onChange={e => setDue(e.target.value)}/></label>
      {button("plan", progress < 0 || progress > 99 || !Number.isInteger(progress))}
    </div>}
    {!ticket.recipient_id && ["working", "done"].includes(ticket.status) && <div className="flex flex-wrap gap-2">
      <select className="input min-w-0 flex-1" aria-label="연결할 배포 버전" value={release} onChange={e => setRelease(e.target.value)}>
        <option value="">연결할 Hub 배포 버전 선택 (선택 사항)</option>
        {versions.map(v => <option key={v.version_id} value={v.version_id}>{v.name} v{v.version_number}</option>)}
      </select>{closed && button("link", !release)}
    </div>}
    {ticket.public_summary && <p className="text-xs text-slate-600">일정, 진행률, 배포 버전은 게시판에 공개됩니다. 처리 메모는 비공개입니다.</p>}
    <label className="grid gap-1 text-sm">{ticket.recipient_id ? "질문자와 제작자에게 공개되는 답변" : "요청자에게 공개되는 메모"}
      <textarea className="input min-h-20" value={note} onChange={e => setNote(e.target.value)}
        maxLength={2000} placeholder={closed ? "재접수 사유를 적어 주세요." : "진행 상황이나 처리 결과를 입력하세요. 완료·반려 시 필수입니다."}/>
    </label>
    {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">{closed ? button("reopen", !note.trim()) : <>
      {ticket.status === "open" ? button("start") : button("complete", !note.trim())}
      {button("note", !note.trim())}{button("reject", !note.trim())}
    </>}</div>
  </fieldset>;
}
