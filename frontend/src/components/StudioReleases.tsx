import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiFetch } from "../api/client";
import { getDraftVersion } from "../pages/agentBuilderUtils";
import { useAuthStore } from "../stores/authStore";
import type { Agent, PublishRequest } from "../types/domain";
import { refreshReleases } from "./admin/releaseReview";

type Row = { id: string; label: string; submit?: (note: string) => Promise<unknown> };

export function BatchActions({ rows, approval = false }: { rows: Row[]; approval?: boolean }) {
  const client = useQueryClient();
  const [checked, setChecked] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string[]>([]);
  const selected = rows.filter(row => checked.includes(row.id));
  const action = approval ? "일괄 승인" : "묶음 배포 요청";

  async function submit() {
    if (!window.confirm(selected.map(row => row.label).join("\n") + "\n" + selected.length + "건을 " + action + "하시겠습니까?")) return;
    setBusy(true);
    setResult([]);
    const failures: string[] = [];
    try {
      if (approval) {
        await apiFetch("/api/admin/publish-requests/approve-batch", {
          method: "POST", body: JSON.stringify({ ids: selected.map(row => row.id), comment: note.trim() }),
        });
      } else {
        for (const row of selected) {
          try { await row.submit!(note.trim()); }
          catch (error) { failures.push(row.label + " · " + String(error)); }
        }
      }
      setResult([action + " 완료 " + (selected.length - failures.length) + "건", ...failures]);
      setChecked([]);
      if (!failures.length) setNote("");
    } catch (error) {
      setResult([String(error)]);
    } finally {
      await refreshReleases(client);
      setBusy(false);
    }
  }

  if (!rows.length && !result.length && !busy) return null;
  return <details className="my-3 rounded-lg border border-slate-200 p-3 text-sm">
    <summary className="cursor-pointer font-semibold">{action} · {selected.length}건 선택</summary>
    <fieldset disabled={busy} className="mt-2 grid gap-2">
      <p className="text-xs text-slate-600">{approval
        ? "검토를 마친 요청만 선택하세요. 한 건이라도 실패하면 전체가 취소됩니다."
        : "저장된 초안과 첨부 문서를 건별로 검증합니다. 통과한 요청만 접수됩니다. 미저장·검토 중·예시 질문이 없는 초안은 제외됩니다."}</p>
      <div className="max-h-56 overflow-auto">
        {rows.map(row => <label className="flex items-center gap-2 py-1" key={row.id}>
          <input type="checkbox" checked={checked.includes(row.id)} onChange={e =>
            setChecked(e.target.checked ? [...checked, row.id] : checked.filter(id => id !== row.id))} />
          {row.label}
        </label>)}
      </div>
      <input className="input" value={note} maxLength={500} onChange={e => setNote(e.target.value)}
        placeholder={approval ? "공통 검토 의견" : "공통 배포 메모"} />
      <button className="button button-primary" disabled={!selected.length || selected.length > 50} onClick={submit}>
        {busy ? "처리 중…" : action + " (최대 50건)"}
      </button>
    </fieldset>
    <div role="status">{result.map((line, i) => <p key={i}>{line}</p>)}</div>
  </details>;
}

const labels: Record<string, string> = { pending: "검토 대기", approved: "승인", rejected: "반려" };

export function StudioReleases({ agents, drafts, dirtyId }: { agents: Agent[]; drafts: Agent[]; dirtyId?: string }) {
  const userId = useAuthStore(s => s.user?.id);
  const [filter, setFilter] = useState("");
  const query = useQuery({
    queryKey: ["publish-requests", "mine", userId],
    queryFn: () => apiFetch<PublishRequest[]>("/api/agents/mine/publish-requests"),
    enabled: !!userId, refetchInterval: 30000,
  });
  const requests = query.data ?? [];
  const visible = requests.filter(r => !filter || r.status === filter);
  const rows = drafts.flatMap(agent => {
    const draft = getDraftVersion(agent);
    if (agent.id === dirtyId || !draft?.example_questions.length ||
      agent.versions.some(v => v.lifecycle_status === "pending_review")) return [];
    return [{
      id: draft.id, label: agent.name + " v" + draft.version_number + " · 문서 " + draft.prompt_assets.length + "개",
      submit: (note: string) => apiFetch("/api/agents/" + agent.id + "/publish-requests", {
        method: "POST", body: JSON.stringify({
          note, expected_draft_id: draft.id, expected_published_id: agent.current_published_version_id,
          documents: draft.prompt_assets.map(({ file_name, usage_mode, checksum, document_meta }) => ({
            file_name, usage_mode, checksum, expected_revision: document_meta?.modified_at ?? "",
          })),
        }),
      }),
    }];
  });
  return <>
    <details className="mt-3 rounded-lg border border-slate-200 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">내 배포 요청 · 대기 {requests.filter(r => r.status === "pending").length}건 / 전체 {requests.length}건</summary>
      <div className="my-2 flex gap-2">
        <select aria-label="내 요청 상태" className="input" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">전체 상태</option>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button className="button" onClick={() => query.refetch()}>새로고침</button>
      </div>
      {query.isError ? "요청 내역을 불러오지 못했습니다." : query.isLoading ? "조회 중…" : !visible.length && "해당 요청이 없습니다."}
      <ul className="max-h-80 divide-y overflow-auto">{visible.map(r => {
        const agent = agents.find(a => a.id === r.agent_id);
        const version = agent?.versions.find(v => v.id === r.agent_version_id);
        return <li className="py-2" key={r.id}>
          <strong>{labels[r.status] ?? r.status}</strong> · {agent?.name ?? r.agent_id} {version && "v" + version.version_number}
          <p className="text-xs text-slate-600">요청 {new Date(r.created_at).toLocaleString()}
            {r.reviewed_at && " · 처리 " + new Date(r.reviewed_at).toLocaleString()}</p>
          {r.review_comment && <p className="whitespace-pre-wrap break-words">검토 의견 · {r.review_comment}</p>}
        </li>;
      })}</ul>
    </details>
    <BatchActions rows={rows} />
  </>;
}
