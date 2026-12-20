import { RotateCcw, Share2, Trash2, UserMinus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AgentCard } from "../types/domain";
import { SharedComboShareEditor } from "./SharedComboShareEditor";
import {
  createSharedCombo,
  deleteSharedCombo,
  leaveSharedCombo,
  listSharedCombos,
  resolveSharedComboAgents,
  sharedComboSummary,
  sharedTargetLabel,
  updateSharedComboShare,
} from "./sharedCombosApi";
import type { SharedCombo, SharedComboShareInput } from "./sharedCombosApi";

type Props = {
  selected: AgentCard[];
  accessible: AgentCard[];
  ready: boolean;
  maxSelected: number;
  nameMaxLength: number;
  onRestore: (agents: AgentCard[], info: { name: string; missing: number }) => void;
};

const errorText = (error: unknown) => (error instanceof Error ? error.message : "요청을 처리하지 못했습니다.");

/** 서버에 저장되는 개인 조합과 팀 공유 조합. 브라우저 저장 조합과는 별개다. */
export function SharedCombosSection({ selected, accessible, ready, maxSelected, nameMaxLength, onRestore }: Props) {
  const [combos, setCombos] = useState<SharedCombo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [sharing, setSharing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setCombos(await listSharedCombos());
      setError("");
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      await refresh();
      return true;
    } catch (reason) {
      setError(errorText(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(share?: SharedComboShareInput) {
    const trimmed = name.trim();
    if (!trimmed) return setError("조합 이름을 입력하세요.");
    if (!selected.length) return setError("저장할 에이전트를 먼저 선택하세요.");
    const ok = await run(() => createSharedCombo(trimmed, selected.map((agent) => agent.version_id), share));
    if (ok) {
      setName("");
      setSharing(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-2 border-t border-dashed border-slate-200 pt-2">
      <div className="text-xs font-medium text-slate-600">서버 저장 · 팀 공유</div>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          className="input h-8 min-w-0 flex-1 basis-40 text-sm"
          placeholder="서버에 저장할 조합 이름"
          aria-label="서버 조합 이름"
          maxLength={nameMaxLength}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button type="button" className="button h-8 shrink-0" disabled={busy || !selected.length} onClick={() => void save()}>
          저장
        </button>
        <button
          type="button"
          className="button h-8 shrink-0"
          disabled={busy || !selected.length}
          onClick={() => setSharing((value) => !value)}
        >
          <Share2 size={14} /> 공유하며 저장
        </button>
      </div>
      {sharing ? (
        <SharedComboShareEditor busy={busy} submitLabel="공유하며 저장" onSubmit={(share) => void save(share)} onCancel={() => setSharing(false)} />
      ) : null}
      {error ? <div className="break-words text-xs text-rose-700" role="alert">{error}</div> : null}
      {loaded && !combos.length && !error ? <div className="text-xs text-slate-500">서버에 저장된 조합이 없습니다.</div> : null}
      <ul className="grid min-w-0 gap-1.5">
        {combos.map((combo) => (
          <li key={combo.id} className="grid min-w-0 gap-1.5 border border-slate-200 px-2 py-1" style={{ borderRadius: 8 }}>
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm" title={combo.name}>
                {combo.name}
                <span className="ml-1 text-xs text-slate-500">{sharedComboSummary(combo)}</span>
                <span className="ml-1 text-xs text-slate-400">{sharedTargetLabel(combo)}</span>
              </span>
              <button
                type="button"
                className="button h-7 shrink-0 px-2 text-xs"
                disabled={!ready || combo.available_count === 0}
                aria-label={`${combo.name} 서버 조합 불러오기`}
                onClick={() => {
                  const { agents, missing } = resolveSharedComboAgents(combo, accessible, maxSelected);
                  onRestore(agents, { name: combo.name, missing });
                }}
              >
                <RotateCcw size={13} /> 불러오기
              </button>
              {combo.is_owner ? (
                <>
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-slate-400 hover:text-slate-900"
                    aria-label={`${combo.name} 공유 설정`}
                    title="공유 설정"
                    onClick={() => setEditingId(editingId === combo.id ? null : combo.id)}
                  >
                    <Share2 size={14} />
                  </button>
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-slate-400 hover:text-rose-700"
                    aria-label={`${combo.name} 서버 조합 삭제`}
                    title="삭제 (공유도 함께 해제)"
                    disabled={busy}
                    onClick={() => void run(() => deleteSharedCombo(combo.id))}
                  >
                    <Trash2 size={14} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-slate-400 hover:text-rose-700"
                  aria-label={`${combo.name} 공유받은 조합 제거`}
                  title="내 목록에서 제거"
                  disabled={busy}
                  onClick={() => void run(() => leaveSharedCombo(combo.id))}
                >
                  <UserMinus size={14} />
                </button>
              )}
            </div>
            {combo.items.some((item) => item.status !== "available") ? (
              <ul className="grid gap-0.5 text-xs text-amber-700">
                {combo.items.map((item, index) =>
                  item.status === "available" ? null : (
                    <li key={`${item.version_id ?? "x"}-${index}`} className="break-words">
                      {item.name ?? "사용할 수 없는 에이전트"} — {item.status === "updated" ? "새 버전으로 대체됨" : "사용 불가"}
                    </li>
                  ),
                )}
              </ul>
            ) : null}
            {combo.is_owner && editingId === combo.id ? (
              <SharedComboShareEditor
                busy={busy}
                submitLabel="공유 저장"
                initialEmails={combo.recipients.map((recipient) => recipient.email)}
                initialDepartment={Boolean(combo.shared_with_department)}
                onSubmit={(share) => void run(() => updateSharedComboShare(combo.id, share)).then((ok) => ok && setEditingId(null))}
                onCancel={() => setEditingId(null)}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
