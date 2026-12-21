import { Check, Search, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatSession } from "../types/domain";

const PAGE_SIZE = 40;
const dateFormat = new Intl.DateTimeFormat("ko-KR", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

type Props = {
  sessions?: ChatSession[];
  activeId: string | null;
  loading: boolean;
  failed: boolean;
  deleting: boolean;
  onOpen: (id: string) => void;
  onRetry: () => void;
  onDelete: (payload: { session_ids: string[] } | { delete_all: true }, done: () => void) => void;
};

export function ChatHistory({ sessions = [], activeId, loading, failed, deleting, onOpen, onRetry, onDelete }: Props) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [notice, setNotice] = useState("");
  const pendingFocus = useRef<{ ids: string[]; index: number } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const search = query.trim().toLowerCase();
  const results = useMemo(() => !search ? sessions : sessions.filter((session) =>
    session.title.toLowerCase().includes(search) ||
    session.selected_agents?.some((agent) => agent.name.toLowerCase().includes(search)),
  ), [sessions, search]);
  const visible = results.slice(0, limit);
  const selected = selection ? sessions.filter((item) => selection.has(item.id)) : [];
  const allChecked = visible.length > 0 && visible.every((item) => selection?.has(item.id));

  function changeQuery(value: string) {
    setQuery(value);
    setLimit(PAGE_SIZE);
    if (selection) setSelection(new Set());
  }

  function toggle(ids: string[], checked: boolean) {
    const next = new Set(selection);
    for (const id of ids) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    setSelection(next);
  }

  function remove(ids?: string[]) {
    const message = ids
      ? `선택한 대화 ${ids.length}개를 삭제할까요?`
      : `전체 대화 이력 ${sessions.length}개를 모두 삭제할까요?`;
    if (!window.confirm(message)) return;
    const firstIndex = ids ? visible.findIndex((item) => ids.includes(item.id)) : 0;
    onDelete(ids ? { session_ids: ids } : { delete_all: true }, () => {
      pendingFocus.current = { ids: ids ?? sessions.map((item) => item.id), index: Math.max(0, firstIndex) };
      setSelection(null);
      setNotice(ids ? `대화 ${ids.length}개를 삭제했습니다.` : "전체 대화 이력을 삭제했습니다.");
    });
  }

  // 삭제 완료 후 사라진 행 대신 남은 행 또는 검색창으로 포커스를 옮긴다.
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || deleting) return;
    if (sessions.some((item) => pending.ids.includes(item.id))) return;
    pendingFocus.current = null;
    const rows = listRef.current?.querySelectorAll<HTMLElement>("[data-history-row]");
    const target = rows?.length ? rows[Math.min(pending.index, rows.length - 1)] : searchRef.current;
    target?.focus();
  }, [sessions, selection, deleting]);

  const status = notice || (selection
    ? `선택 모드입니다. ${selected.length}개 선택됨. 표시된 대화 ${visible.length}개.`
    : "");

  function toggleSelectionMode() {
    setNotice("");
    setSelection(selection ? null : new Set());
  }

  return (
    <section aria-label="대화 목록" className="mt-3 flex min-h-0 flex-1 flex-col gap-2 border-t border-slate-300 pt-3">
      <p role="status" aria-live="polite" className="sr-only">{status}</p>
      <div className="flex shrink-0 items-center justify-between px-1">
        <h2 className="text-sm font-semibold">
          대화 이력 <span className="ml-1 text-xs font-normal text-slate-500">{search ? `${results.length} / ` : ""}{sessions.length}</span>
        </h2>
        <button className="min-h-8 px-2 text-xs font-medium text-slate-600 hover:underline disabled:opacity-50"
          disabled={deleting || (!sessions.length && !selection)}
          aria-pressed={Boolean(selection)} onClick={toggleSelectionMode}>
          {selection ? "선택 취소" : "선택"}
        </button>
      </div>
      <div className="search-field shrink-0">
        <Search size={15} className="search-field-icon" />
        <input ref={searchRef} className="input search-field-input-sm pr-9 md:text-xs" aria-label="대화 또는 에이전트 검색"
          placeholder="대화 또는 에이전트 검색" value={query} disabled={deleting}
          onChange={(event) => changeQuery(event.target.value)} />
        {query && <button className="absolute inset-y-0 right-0 grid w-9 place-items-center text-slate-500"
          aria-label="검색어 지우기" disabled={deleting} onClick={() => changeQuery("")}><X size={15} /></button>}
      </div>
      {selection && (
        <div className="flex shrink-0 flex-wrap items-center gap-1 text-xs">
          <button className="min-h-9 px-1.5" disabled={deleting || !visible.length}
            onClick={() => toggle(visible.map((item) => item.id), !allChecked)}>
            {allChecked ? "표시된 대화 선택 해제" : `표시된 ${visible.length}개 선택`}
          </button>
          <button className="min-h-9 px-1.5 font-medium text-rose-700 disabled:text-slate-400"
            disabled={deleting || !selected.length} onClick={() => remove(selected.map((item) => item.id))}>
            선택 삭제 ({selected.length})
          </button>
          {!search && <button className="ml-auto min-h-9 px-1.5 text-rose-700" disabled={deleting || !sessions.length}
            onClick={() => remove()}>전체 삭제</button>}
        </div>
      )}
      {failed && <div role="alert" className="flex items-center justify-between gap-2 p-2 text-xs text-rose-800">
        이력을 불러오지 못했습니다.
        <button className="underline" onClick={onRetry} disabled={loading}>다시 시도</button>
      </div>}
      <div ref={listRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto pb-2" aria-busy={loading}>
        {visible.map((item) => {
          const active = item.id === activeId;
          const checked = selection?.has(item.id);
          return (
            <div key={item.id} className={`group flex items-stretch rounded-lg border hover:bg-white ${
              active || checked ? "border-slate-300 bg-white shadow-sm" : "border-transparent"
            }`}>
              <button className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-left"
                data-history-row type="button"
                aria-current={active && !selection ? "page" : undefined}
                aria-pressed={selection ? Boolean(checked) : undefined} disabled={deleting}
                onClick={() => selection ? toggle([item.id], !checked) : onOpen(item.id)}>
                {selection && <span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${checked ? "border-slate-900 bg-slate-900 text-white" : "border-slate-400"}`}>
                  {checked && <Check size={12} />}
                </span>}
                <span className="min-w-0">
                  <span className={`block truncate text-sm ${active ? "font-semibold" : ""}`}>{item.title}</span>
                  <span className="mt-1 flex gap-1.5 text-xs text-slate-500">
                    <time className="shrink-0" dateTime={item.updated_at}>{dateFormat.format(new Date(item.updated_at))}</time>
                    <span className="truncate">{item.selected_agents?.map((agent) => agent.name).join(", ")}</span>
                  </span>
                </span>
              </button>
              {!selection && <button className="grid w-11 place-items-center rounded-lg text-slate-500 hover:text-rose-700 focus:opacity-100 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 md:w-9"
                disabled={deleting} aria-label={`${item.title} 삭제`} onClick={() => remove([item.id])}>
                <Trash2 size={15} />
              </button>}
            </div>
          );
        })}
        {!failed && !results.length && <p role="status" className="p-2 text-xs leading-5 text-slate-600">
          {loading ? "이력을 불러오는 중입니다." : search ? "일치하는 대화가 없습니다." : "첫 메시지를 보내면 대화가 여기에 표시됩니다."}
        </p>}
        {results.length > limit && <button className="button w-full text-xs" onClick={() => setLimit(limit + PAGE_SIZE)}>
          이전 대화 더 보기 ({results.length - limit})
        </button>}
      </div>
    </section>
  );
}
