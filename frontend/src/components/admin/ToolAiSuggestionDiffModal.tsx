import { Check, FileDiff, Minus, Plus, X } from "lucide-react";
import type { ToolAiAssistTarget } from "./toolAuthoringAssist";

type DiffLine =
  | { type: "context"; text: string; oldLine: number; newLine: number }
  | { type: "removed"; text: string; oldLine: number }
  | { type: "added"; text: string; newLine: number };

type Props = {
  target: ToolAiAssistTarget;
  currentValue: string;
  suggestedValue: string;
  onClose: () => void;
  onConfirm: () => void;
};

export function ToolAiSuggestionDiffModal({ target, currentValue, suggestedValue, onClose, onConfirm }: Props) {
  const diffLines = buildToolAiLineDiff(currentValue, suggestedValue);
  const additions = diffLines.filter((line) => line.type === "added").length;
  const deletions = diffLines.filter((line) => line.type === "removed").length;
  const targetLabel = target === "schema" ? "입력 스키마" : "코드";

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-3" role="dialog" aria-modal="true" aria-label={`${targetLabel} AI 수정안 비교`}>
      <section className="flex max-h-[calc(100vh-1.5rem)] w-[min(72rem,calc(100vw-1.5rem))] flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl" style={{ borderRadius: 8 }}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 truncate text-base font-semibold text-slate-950">
              <FileDiff size={16} /> {targetLabel} AI 수정안 비교
            </h3>
            <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
              <span className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-700" style={{ borderRadius: 999 }}>
                <Plus size={11} /> {additions}
              </span>
              <span className="inline-flex items-center gap-1 border border-rose-200 bg-rose-50 px-2 py-0.5 text-rose-700" style={{ borderRadius: 999 }}>
                <Minus size={11} /> {deletions}
              </span>
            </div>
          </div>
          <button className="button h-8 px-2" aria-label="AI 수정안 비교 닫기" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto bg-slate-950 p-3 text-xs text-slate-100">
          <table className="w-full min-w-[42rem] border-separate border-spacing-0 font-mono">
            <tbody>
              {diffLines.length ? diffLines.map((line, index) => (
                <tr key={`${line.type}-${index}`} className={lineClass(line.type)}>
                  <td className="w-12 select-none px-2 py-0.5 text-right text-slate-500">{line.type === "added" ? "" : line.oldLine}</td>
                  <td className="w-12 select-none border-r border-slate-800 px-2 py-0.5 text-right text-slate-500">{line.type === "removed" ? "" : line.newLine}</td>
                  <td className="w-6 select-none px-2 py-0.5 text-center font-semibold">{linePrefix(line.type)}</td>
                  <td className="whitespace-pre-wrap break-words px-2 py-0.5 leading-5">{line.text || " "}</td>
                </tr>
              )) : (
                <tr>
                  <td className="px-3 py-8 text-center text-slate-400" colSpan={4}>변경된 줄이 없습니다.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-3">
          <div className="text-xs text-slate-500">적용하면 현재 {targetLabel} 값을 AI 제안으로 교체합니다.</div>
          <div className="flex gap-2">
            <button className="button h-9" onClick={onClose}>취소</button>
            <button className="button button-primary h-9" onClick={onConfirm}>
              <Check size={15} /> 적용
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

export function buildToolAiLineDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  const dp = Array.from({ length: oldLines.length + 1 }, () => new Array<number>(newLines.length + 1).fill(0));
  for (let oldIndex = oldLines.length - 1; oldIndex >= 0; oldIndex -= 1) {
    for (let newIndex = newLines.length - 1; newIndex >= 0; newIndex -= 1) {
      dp[oldIndex][newIndex] =
        oldLines[oldIndex] === newLines[newIndex]
          ? dp[oldIndex + 1][newIndex + 1] + 1
          : Math.max(dp[oldIndex + 1][newIndex], dp[oldIndex][newIndex + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let oldIndex = 0;
  let newIndex = 0;
  while (oldIndex < oldLines.length || newIndex < newLines.length) {
    if (oldIndex < oldLines.length && newIndex < newLines.length && oldLines[oldIndex] === newLines[newIndex]) {
      lines.push({ type: "context", text: oldLines[oldIndex], oldLine: oldIndex + 1, newLine: newIndex + 1 });
      oldIndex += 1;
      newIndex += 1;
    } else if (
      newIndex >= newLines.length ||
      (oldIndex < oldLines.length && dp[oldIndex + 1][newIndex] >= dp[oldIndex][newIndex + 1])
    ) {
      lines.push({ type: "removed", text: oldLines[oldIndex], oldLine: oldIndex + 1 });
      oldIndex += 1;
    } else {
      lines.push({ type: "added", text: newLines[newIndex], newLine: newIndex + 1 });
      newIndex += 1;
    }
  }
  return lines;
}

function splitLines(value: string) {
  return value.replace(/\r\n/g, "\n").split("\n");
}

function lineClass(type: DiffLine["type"]) {
  if (type === "added") return "bg-emerald-950/45 text-emerald-100";
  if (type === "removed") return "bg-rose-950/45 text-rose-100";
  return "text-slate-300";
}

function linePrefix(type: DiffLine["type"]) {
  if (type === "added") return "+";
  if (type === "removed") return "-";
  return " ";
}
