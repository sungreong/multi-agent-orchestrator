import { Brain, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api/client";
import type { AgentCard } from "../types/domain";

type MemoryEntry = {
  id: string;
  agent_id: string;
  content: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

const MAX_LENGTH = 500;
const btn =
  "inline-flex h-8 items-center gap-1.5 border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-slate-300 disabled:opacity-50";

export function AgentMemory({ agents }: { agents: AgentCard[] }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [agentId, setAgentId] = useState("");
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const busy = saving || loading;
  const [error, setError] = useState("");

  const uniqueAgents = agents.filter((a, i) => agents.findIndex((b) => b.agent_id === a.agent_id) === i);
  const activeAgentId = uniqueAgents.some((a) => a.agent_id === agentId) ? agentId : uniqueAgents[0]?.agent_id ?? "";

  useEffect(() => {
    if (!open || !activeAgentId) {
      setEntries([]);
      return;
    }
    let cancelled = false;
    setEntries([]);
    setLoading(true);
    setError("");
    apiFetch<MemoryEntry[]>(`/api/agent-memories?agent_id=${encodeURIComponent(activeAgentId)}`)
      .then((rows) => !cancelled && setEntries(rows))
      .catch((e: unknown) => !cancelled && setError(message(e)))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => {
      cancelled = true;
    };
  }, [open, activeAgentId]);

  function openDialog() {
    setOpen(true);
    dialogRef.current?.showModal();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const content = draft.trim();
    if (!content || !activeAgentId) return;
    void run(async () => {
      if (editingId) {
        const updated = await apiFetch<MemoryEntry>(`/api/agent-memories/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify({ content }),
        });
        setEntries((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
      } else {
        const created = await apiFetch<MemoryEntry>("/api/agent-memories", {
          method: "POST",
          body: JSON.stringify({ agent_id: activeAgentId, content }),
        });
        setEntries((rows) => [...rows, created]);
      }
      setDraft("");
      setEditingId(null);
    });
  }

  function toggle(entry: MemoryEntry) {
    void run(async () => {
      const updated = await apiFetch<MemoryEntry>(`/api/agent-memories/${entry.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !entry.enabled }),
      });
      setEntries((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
    });
  }

  function remove(entry: MemoryEntry) {
    void run(async () => {
      await apiFetch(`/api/agent-memories/${entry.id}`, { method: "DELETE" });
      setEntries((rows) => rows.filter((r) => r.id !== entry.id));
      if (editingId === entry.id) cancelEdit();
    });
  }

  function setAll(enabled: boolean) {
    void run(async () => {
      await apiFetch(`/api/agent-memories/agents/${activeAgentId}/enabled`, {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      });
      setEntries((rows) => rows.map((r) => ({ ...r, enabled })));
    });
  }

  function clearAll() {
    if (!window.confirm("이 에이전트의 메모리를 모두 삭제할까요?")) return;
    void run(async () => {
      await apiFetch(`/api/agent-memories/agents/${activeAgentId}`, { method: "DELETE" });
      setEntries([]);
      cancelEdit();
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft("");
  }

  return (
    <>
      <button
        className="chat-action"
        aria-label="메모리"
        onClick={openDialog}
        disabled={!uniqueAgents.length}
        title="에이전트 메모리"
        aria-haspopup="dialog"
        type="button"
      >
        <Brain size={18} />
      </button>
      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        aria-label="에이전트 메모리"
        className="m-auto w-[min(560px,92vw)] border border-slate-200 bg-white p-0 text-sm text-slate-900 backdrop:bg-slate-950/45"
        style={{ borderRadius: 8 }}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold">에이전트 메모리</h2>
          <button className={btn} style={{ borderRadius: 8 }} onClick={closeDialog} aria-label="닫기" type="button">
            <X size={14} />
          </button>
        </div>
        <div className="grid gap-3 px-4 py-3">
          <p className="text-xs leading-5 text-slate-600">
            직접 입력한 내용만 저장되며, 켜 둔 항목만 해당 에이전트 실행에 참고됩니다. 대화에서 자동으로 추가되지 않습니다.
          </p>
          <select
            className="h-9 border border-slate-200 bg-white px-2 text-sm"
            style={{ borderRadius: 8 }}
            disabled={saving}
            value={activeAgentId}
            onChange={(e) => {
              setAgentId(e.target.value);
              cancelEdit();
            }}
            aria-label="에이전트 선택"
          >
            {uniqueAgents.map((a) => (
              <option key={a.agent_id} value={a.agent_id}>
                {a.name}
              </option>
            ))}
          </select>
          {error ? <p className="text-xs text-red-600" role="alert">{error}</p> : null}
          <ul className="grid max-h-64 gap-2 overflow-y-auto">
            {loading ? <li>불러오는 중…</li> : entries.length === 0 ? <li className="text-xs text-slate-500">저장된 메모리가 없습니다.</li> : null}
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex items-start gap-2 border border-slate-200 p-2"
                style={{ borderRadius: 8 }}
              >
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={entry.enabled}
                  disabled={busy}
                  onChange={() => toggle(entry)}
                  aria-label="사용"
                />
                <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${entry.enabled ? "" : "text-slate-400"}`}>
                  {entry.content}
                </span>
                <button
                  className={btn}
                  style={{ borderRadius: 8 }}
                  disabled={busy}
                  onClick={() => {
                    setEditingId(entry.id);
                    setDraft(entry.content);
                  }}
                  aria-label="수정"
                  type="button"
                >
                  <Pencil size={14} />
                </button>
                <button
                  className={btn}
                  style={{ borderRadius: 8 }}
                  disabled={busy}
                  onClick={() => remove(entry)}
                  aria-label="삭제"
                  type="button"
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
          <textarea
            className="min-h-20 border border-slate-200 p-2 text-sm"
            style={{ borderRadius: 8 }}
            maxLength={MAX_LENGTH}
            placeholder="예: 답변은 항상 표로 정리해 주세요."
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="메모리 내용"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button className={btn} style={{ borderRadius: 8 }} disabled={busy || !draft.trim()} onClick={save} type="button">
              <Plus size={14} /> {editingId ? "수정 저장" : "추가"}
            </button>
            {editingId ? (
              <button className={btn} style={{ borderRadius: 8 }} onClick={cancelEdit} type="button">
                수정 취소
              </button>
            ) : null}
            <span className="text-xs text-slate-500">{draft.length}/{MAX_LENGTH}</span>
            <span className="flex-1" />
            <button className={btn} style={{ borderRadius: 8 }} disabled={busy || !entries.length} onClick={() => setAll(false)} type="button">
              모두 끄기
            </button>
            <button className={btn} style={{ borderRadius: 8 }} disabled={busy || !entries.length} onClick={() => setAll(true)} type="button">
              모두 켜기
            </button>
            <button className={btn} style={{ borderRadius: 8 }} disabled={busy || !entries.length} onClick={clearAll} type="button">
              전체 삭제
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "요청 처리에 실패했습니다.";
}
