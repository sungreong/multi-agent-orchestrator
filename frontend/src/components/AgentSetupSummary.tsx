import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Circle, Info, ListChecks } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

export type AgentSetupStatus = "done" | "todo" | "warning" | "info";

export type AgentSetupItem = {
  id: string;
  label: string;
  detail: ReactNode;
  status: AgentSetupStatus;
  optional?: boolean;
};

type Props = {
  title: string;
  subtitle?: string;
  items: AgentSetupItem[];
  footer?: ReactNode;
  compact?: boolean;
  collapsible?: boolean;
  defaultExpanded?: boolean;
};

const statusMeta: Record<AgentSetupStatus, { label: string; className: string }> = {
  done: { label: "완료", className: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  todo: { label: "필요", className: "border-slate-300 bg-white text-slate-600" },
  warning: { label: "확인", className: "border-amber-200 bg-amber-50 text-amber-700" },
  info: { label: "선택", className: "border-sky-200 bg-sky-50 text-sky-700" },
};

export function AgentSetupSummary({
  title,
  subtitle,
  items,
  footer,
  compact = false,
  collapsible = false,
  defaultExpanded = true,
}: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const isExpanded = !collapsible || expanded;
  const requiredItems = items.filter((item) => !item.optional);
  const completedRequired = requiredItems.filter((item) => item.status === "done").length;
  const progress = requiredItems.length ? Math.round((completedRequired / requiredItems.length) * 100) : 100;

  return (
    <section className={`border border-slate-200 bg-white ${compact ? "p-2.5" : "p-3"}`} style={{ borderRadius: 8 }}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={`inline-flex min-w-0 items-center gap-2 font-semibold text-slate-950 ${compact ? "text-sm" : ""}`}>
            <ListChecks size={compact ? 14 : 16} />
            <span className="truncate">{title}</span>
          </div>
          {subtitle && !compact && isExpanded ? <p className="mt-1 text-xs leading-5 text-slate-500">{subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-600" style={{ borderRadius: 999 }}>
            {completedRequired}/{requiredItems.length}
          </span>
          {collapsible ? (
            <button
              className="button h-8 px-2 text-xs"
              type="button"
              aria-expanded={isExpanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {isExpanded ? "접기" : "자세히"}
            </button>
          ) : null}
        </div>
      </div>

      <div className={`${compact ? "mt-2 h-1" : "mt-3 h-1.5"} overflow-hidden bg-slate-100`} style={{ borderRadius: 999 }}>
        <div className="h-full bg-slate-900 transition-all" style={{ width: `${progress}%` }} />
      </div>

      {isExpanded ? (
        <div className={`${compact ? "mt-2 gap-1.5" : "mt-3 gap-2"} grid ${compact ? "" : "sm:grid-cols-2"}`}>
          {items.map((item) => (
            <SetupRow key={item.id} item={item} compact={compact} />
          ))}
        </div>
      ) : null}

      {footer && isExpanded ? <div className={`${compact ? "mt-2 pt-2" : "mt-3 pt-3"} border-t border-slate-100`}>{footer}</div> : null}
    </section>
  );
}

function SetupRow({ item, compact }: { item: AgentSetupItem; compact: boolean }) {
  const meta = statusMeta[item.status];
  const Icon = iconForStatus(item.status);
  return (
    <div className={`flex min-w-0 items-start gap-2 border border-slate-100 bg-slate-50/70 ${compact ? "p-1.5" : "p-2"}`} style={{ borderRadius: 6 }}>
      <Icon className={item.status === "done" ? "text-emerald-600" : item.status === "warning" ? "text-amber-600" : "text-slate-400"} size={compact ? 13 : 15} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className={`truncate font-medium text-slate-800 ${compact ? "text-xs" : "text-sm"}`}>{item.label}</span>
          <span className={`shrink-0 border px-1.5 py-0.5 text-[11px] font-medium ${meta.className}`} style={{ borderRadius: 999 }}>
            {meta.label}
          </span>
        </div>
        <div className={`mt-0.5 text-xs leading-4 text-slate-500 ${compact ? "line-clamp-1" : "line-clamp-2"}`}>{item.detail}</div>
      </div>
    </div>
  );
}

function iconForStatus(status: AgentSetupStatus) {
  if (status === "done") return CheckCircle2;
  if (status === "warning") return AlertTriangle;
  if (status === "info") return Info;
  return Circle;
}
