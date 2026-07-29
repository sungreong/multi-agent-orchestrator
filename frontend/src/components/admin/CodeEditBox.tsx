import { Check, Copy } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { copyText } from "../../utils/clipboard";

type CodeEditBoxProps = {
  ariaLabel: string;
  languageLabel: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  minHeightClass?: string;
  placeholder?: string;
};

export function CodeEditBox({
  ariaLabel,
  languageLabel,
  value,
  onChange,
  disabled = false,
  minHeightClass = "min-h-28",
  placeholder,
}: CodeEditBoxProps) {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const lineNumbers = useMemo(
    () => Array.from({ length: Math.max(1, value.split("\n").length) }, (_, index) => index + 1),
    [value],
  );

  async function handleCopy() {
    await copyText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div className="overflow-hidden border border-slate-800 bg-slate-950 shadow-inner focus-within:border-sky-400 focus-within:ring-2 focus-within:ring-sky-100" style={{ borderRadius: 8 }}>
      <div className="flex h-9 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 text-xs text-slate-300">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-semibold text-slate-100">{languageLabel}</span>
          <span className="shrink-0 text-slate-500">{lineNumbers.length}줄</span>
        </div>
        <button
          className="inline-flex h-7 shrink-0 items-center gap-1 border border-slate-700 bg-slate-950 px-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
          style={{ borderRadius: 6 }}
          type="button"
          disabled={!value}
          title={`${languageLabel} 복사`}
          aria-label={`${languageLabel} 복사`}
          onClick={handleCopy}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? "복사됨" : "복사"}
        </button>
      </div>
      <div className="flex min-w-0 items-stretch">
        <div
          ref={gutterRef}
          className={`w-12 shrink-0 select-none overflow-hidden border-r border-slate-800 bg-slate-900 px-2 py-2 text-right font-mono text-xs leading-5 text-slate-500 ${minHeightClass}`}
          aria-hidden="true"
        >
          {lineNumbers.map((lineNumber) => (
            <div key={lineNumber} className="h-5 tabular-nums">
              {lineNumber}
            </div>
          ))}
        </div>
        <textarea
          className={`min-w-0 flex-1 resize-y overflow-auto border-0 bg-slate-950 px-3 py-2 font-mono text-xs leading-5 text-slate-50 outline-none caret-sky-300 transition-colors placeholder:text-slate-500 focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-slate-900 disabled:text-slate-400 ${minHeightClass}`}
          spellCheck={false}
          wrap="off"
          aria-label={ariaLabel}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          style={{ tabSize: 2 }}
          onScroll={(event) => {
            if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
          }}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    </div>
  );
}
