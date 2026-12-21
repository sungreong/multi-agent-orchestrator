import { Bookmark, ChevronDown, RotateCcw, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { AgentCard } from "../types/domain";
import {
  MAX_COMBO_NAME_LENGTH,
  MAX_SAVED_COMBOS,
  addCombo,
  loadCombos,
  persistCombos,
  resolveComboAgents,
} from "../pages/agentHubCombos";
import type { SavedCombo } from "../pages/agentHubCombos";
import { SharedCombosSection } from "./SharedCombosSection";

type Props = {
  userId?: string;
  selected: AgentCard[];
  accessible: AgentCard[];
  /** 에이전트 목록이 모두 로드된 뒤에만 복원을 허용한다. */
  ready: boolean;
  maxSelected: number;
  onRestore: (agents: AgentCard[], info: { name: string; missing: number }) => void;
};

export function HubSavedCombos({ userId, selected, accessible, ready, maxSelected, onRestore }: Props) {
  const [combos, setCombos] = useState<SavedCombo[]>([]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setCombos(loadCombos(userId, maxSelected));
    setError("");
  }, [userId, maxSelected]);

  function update(next: SavedCombo[]) {
    if (!persistCombos(userId, next)) {
      setError("브라우저 저장소에 저장하지 못했습니다.");
      return false;
    }
    setCombos(next);
    return true;
  }

  function save() {
    const result = addCombo(combos, name, selected);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (update(result.combos)) {
      setName("");
      setError("");
    }
  }

  if (!userId) return null;

  return (
    <div className="min-w-0 border-t border-slate-100 pt-2">
      <button
        type="button"
        className="inline-flex max-w-full items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-950"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Bookmark size={14} className="shrink-0" />
        <span className="truncate">저장한 조합 {combos.length}/{MAX_SAVED_COMBOS}</span>
        <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div className="mt-2 grid min-w-0 gap-2">
          <div className="flex min-w-0 flex-wrap gap-2">
            <input
              className="input h-8 min-w-0 flex-1 basis-40 text-sm"
              placeholder="현재 선택을 조합으로 저장"
              aria-label="조합 이름"
              maxLength={MAX_COMBO_NAME_LENGTH}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) save();
              }}
            />
            <button type="button" className="button h-8 shrink-0" disabled={!selected.length} onClick={save}>
              <Save size={14} /> 저장
            </button>
          </div>
          {error ? <div className="break-words text-xs text-rose-700" role="alert">{error}</div> : null}
          {combos.length ? (
            <ul className="grid min-w-0 gap-1.5">
              {combos.map((combo) => (
                <li key={combo.id} className="flex min-w-0 items-center gap-2 border border-slate-200 px-2 py-1" style={{ borderRadius: 8 }}>
                  <span className="min-w-0 flex-1 truncate text-sm" title={combo.name}>
                    {combo.name}
                    <span className="ml-1 text-xs text-slate-500">{combo.versionIds.length}개</span>
                  </span>
                  <button
                    type="button"
                    className="button h-7 shrink-0 px-2 text-xs"
                    disabled={!ready}
                    aria-label={`${combo.name} 조합 불러오기`}
                    onClick={() => {
                      const { agents, missing } = resolveComboAgents(combo, accessible, maxSelected);
                      onRestore(agents, { name: combo.name, missing });
                    }}
                  >
                    <RotateCcw size={13} /> 불러오기
                  </button>
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-slate-400 hover:text-rose-700"
                    aria-label={`${combo.name} 조합 삭제`}
                    title="조합 삭제"
                    onClick={() => update(combos.filter((item) => item.id !== combo.id))}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-xs text-slate-500">저장된 조합이 없습니다.</div>
          )}
          <SharedCombosSection
            selected={selected}
            accessible={accessible}
            ready={ready}
            maxSelected={maxSelected}
            nameMaxLength={MAX_COMBO_NAME_LENGTH}
            onRestore={onRestore}
          />
        </div>
      ) : null}
    </div>
  );
}
