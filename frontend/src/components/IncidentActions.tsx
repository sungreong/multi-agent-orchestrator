import { useAuthStore } from "../stores/authStore";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { listAssignees, listHubAgents } from "../api/endpoints";
import { actions, priorities, type Action, type Detail } from "../pages/incidents";

export function IncidentActions({ issue, admin }: { issue: Detail; admin: boolean }) {
  const system = useAuthStore(s => s.user?.role === "admin");
  const client = useQueryClient();
  const [note, setNote] = useState("");
  const [assignee, setAssignee] = useState("");
  const [priority, setPriority] = useState<string>(issue.priority);
  const [cause, setCause] = useState("");
  const [verification, setVerification] = useState("");
  const [release, setRelease] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const allowed: Action[] = [];
  if (admin) {
    if (issue.status === "open") allowed.push("start");
    if (issue.status === "working") allowed.push("note", "resolve");
    if (["open", "working"].includes(issue.status)) allowed.push("priority", "assign");
    allowed.push("team");
    if (system) allowed.push("internal");
  } else if (issue.reported && issue.status === "verifying") {
    allowed.push("confirm", "reopen");
  } else if (issue.received && ["open", "working"].includes(issue.status)) {
    allowed.push("note");
  }
  const [action, setAction] = useState<Action>(allowed[0]);
  const people = useQuery({ queryKey: ["assignees"], queryFn: listAssignees, enabled: admin && action === "assign" });
  const hub = useQuery({ queryKey: ["issue-releases", issue.id], queryFn: listHubAgents, enabled: admin && action === "resolve" });
  if (!allowed.length) return null;
  const required = !["start", "assign", "confirm"].includes(action);
  const invalid = (required && !note.trim()) || (action === "priority" && priority === issue.priority)
    || (action === "assign" && !assignee) || (action === "resolve" && (!cause.trim() || !verification.trim() || !release));

  async function save() {
    if (busy || invalid) return;
    setBusy(true); setError("");
    try {
      await apiFetch("/api/incidents/" + issue.id, { method: "PATCH", body: JSON.stringify({
        revision: issue.revision, action, note,
        priority: action === "priority" ? priority : undefined,
        assignee_id: action === "assign" ? assignee : undefined,
        ...(action === "resolve" ? { cause, verification, no_release: release === "none",
          release_id: release === "none" ? null : release } : {}),
      }) });
      setNote("");
    } catch (e) { setError(e instanceof Error ? e.message : "처리하지 못했습니다."); }
    finally {
      await Promise.all([client.invalidateQueries({queryKey: ["incident", issue.id]}),
        client.invalidateQueries({queryKey: ["incidents"]})]);
      setBusy(false);
    }
  }
  return <fieldset className="grid min-w-0 gap-3 rounded-xl border border-slate-200 p-4 text-sm" disabled={busy}>
    <label className="grid gap-1 font-semibold">처리 작업
      <select className="input" value={action} onChange={e => {
        setAction(e.target.value as Action); setNote(""); setError("");
      }}>
        {allowed.map(a => <option key={a} value={a}>{actions[a]}</option>)}
      </select>
    </label>
    {action === "priority" && <select aria-label="이슈 우선순위" className="input" value={priority} onChange={e => setPriority(e.target.value)}>
      {Object.entries(priorities).map(([p, label]) => <option key={p} value={p}>{p} · {label}</option>)}
    </select>}
    {action === "assign" && <select className="input" aria-label="담당자" value={assignee} onChange={e => setAssignee(e.target.value)}>
      <option value="">담당자 선택</option>
      {people.data?.map(u =>
        <option key={u.id} value={u.id}>{u.display_name} · {u.role === "operator" ? "운영자" : "관리자"}</option>)}
    </select>}
    {action === "resolve" && <>
      <textarea className="input" maxLength={2000} aria-label="원인" placeholder="원인" value={cause} onChange={e => setCause(e.target.value)}/>
      <textarea className="input" maxLength={2000} aria-label="검증 결과" placeholder="개발 환경의 재현 및 검증 결과" value={verification} onChange={e => setVerification(e.target.value)}/>
      <select aria-label="해결 버전" className="input" value={release} onChange={e => setRelease(e.target.value)}>
        <option value="">배포 여부 선택</option>
        {hub.data?.filter(v => v.agent_id === issue.agent_id && v.version_id !== issue.version_id).map(v =>
          <option key={v.version_id} value={v.version_id}>{v.name} v{v.version_number}</option>)}
        <option value="none">버전 배포 없이 조치함</option>
      </select>
      <p className="text-xs text-slate-600">버전 수정이 필요하면 개발·테스트에서 검증하고 운영 승인 후 해당 버전을 연결하세요.</p>
    </>}
    <label className="grid gap-1 text-sm">{action === "internal" ? "관리자에게만 보이는 메모" : action === "team" ? "운영자와 관리자에게만 보이는 메모" : "신고자와 제작자에게 공유되는 내용"}
      <textarea className="input min-h-20" maxLength={2000} value={note} onChange={e => setNote(e.target.value)}
        placeholder={action === "priority" ? "우선순위 변경 사유" : action === "resolve" ? "조치 내용" : required ? "사유 또는 처리 내용" : "추가 설명 (선택)"}/>
    </label>
    {error && <p className="text-red-700" role="alert">{error}</p>}
    <button disabled={invalid} className="button button-primary justify-self-end" onClick={save}>{actions[action]}</button>
  </fieldset>;
}
