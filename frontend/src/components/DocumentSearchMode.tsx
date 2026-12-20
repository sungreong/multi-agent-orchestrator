import { useId } from "react";
import { ScanSearch, Sparkles, Target, Zap } from "lucide-react";

export const modes = {
  auto: { label: "자동", icon: Sparkles, help: "질문에 맞춰 검색 방법을 선택합니다." },
  quick: { label: "빠른 검색", icon: Zap, help: "의미가 비슷한 문단을 찾아 간단한 질문에 답합니다." },
  exact: { label: "정확한 검색", icon: Target, help: "이름, 수치, 규정처럼 정확한 표현이 중요할 때 원문과 대조합니다." },
  deep: { label: "심층 조사", icon: ScanSearch, help: "연관 문서와 예외 조항을 따라가며 인용문을 확인합니다. 시간이 더 걸릴 수 있습니다." },
};
export type SearchMode = keyof typeof modes;
export const savedMode = (raw: unknown): SearchMode =>
  raw === "quick" || raw === "exact" || raw === "deep" ? raw : "auto";

export type ModeProps = { searchMode: SearchMode; onSearchMode: (mode: SearchMode) => void };

export function DocumentSearchMode({ searchMode, onSearchMode, disabled }: ModeProps & { disabled?: boolean }) {
  const group = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0 rounded-xl border border-slate-200 p-3" aria-describedby={group}>
      <legend className="px-1 text-sm font-semibold text-slate-900">문서 검색 방식</legend>
      <div className="grid grid-cols-2 gap-2">
        {(Object.keys(modes) as SearchMode[]).map(key => {
          const { label, icon: Icon } = modes[key];
          return (
            <label key={key} className="relative min-w-0">
              <input type="radio" name={group} className="peer sr-only" checked={searchMode === key}
                value={key} onChange={() => onSearchMode(key)} />
              <span className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-200 text-sm text-slate-700 peer-checked:border-teal-700 peer-checked:bg-teal-50 peer-checked:font-semibold peer-checked:text-teal-900 peer-focus-visible:ring-2 peer-focus-visible:ring-teal-700 peer-disabled:cursor-default">
                <Icon size={15} aria-hidden />{label}
              </span>
            </label>
          );
        })}
      </div>
      <p id={group} aria-live="polite" className="mt-2 break-keep text-xs leading-5 text-slate-700">
        {modes[searchMode].help} 검색용 문서를 연결하면 적용됩니다.
      </p>
    </fieldset>
  );
}
