import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { copyText } from "../utils/clipboard";

type Props = {
  text: string;
  label: string;
  className?: string;
};

export function CopyTextButton({ text, label, className = "" }: Props) {
  const [copied, setCopied] = useState(false);
  const hasText = text.trim().length > 0;

  async function copyValue() {
    if (!hasText) return;
    await copyText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  if (!hasText) return null;

  return (
    <button
      aria-label={label}
      className={`inline-flex h-7 shrink-0 items-center gap-1 border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 ${className}`}
      onClick={copyValue}
      style={{ borderRadius: 6 }}
      title={label}
      type="button"
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      {copied ? "복사됨" : "복사"}
    </button>
  );
}
