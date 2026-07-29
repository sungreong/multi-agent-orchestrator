import { Check, Copy } from "lucide-react";
import { useState } from "react";

type Props = {
  agentId?: string | null;
  versionId?: string | null;
  publishedVersionId?: string | null;
};

export function AgentIdentityStrip({ agentId, versionId, publishedVersionId }: Props) {
  if (!agentId) {
    return (
      <div className="grid gap-1 border border-slate-200 bg-white p-2 text-xs text-slate-500" style={{ borderRadius: 8 }}>
        <span className="font-medium text-slate-700">ID 추적</span>
        <span>초안을 생성하면 Agent ID가 발급되고, 배포 승인 시 현재 게시 Version ID로 연결됩니다.</span>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-wrap gap-1.5">
      <IdentityChip label="Agent ID" value={agentId} />
      {versionId ? <IdentityChip label="Version ID" value={versionId} /> : null}
      {publishedVersionId ? <IdentityChip label="Published" value={publishedVersionId} /> : null}
    </div>
  );
}

function IdentityChip({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copyValue() {
    await navigator.clipboard?.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600"
      style={{ borderRadius: 999 }}
    >
      <span className="font-semibold text-slate-700">{label}</span>
      <span className="max-w-32 truncate font-mono">{value}</span>
      <button
        type="button"
        className="inline-flex h-4 w-4 items-center justify-center text-slate-500 hover:text-slate-900"
        title={`${label} 복사`}
        aria-label={`${label} 복사`}
        onClick={copyValue}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </span>
  );
}
