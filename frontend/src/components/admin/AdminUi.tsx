import type { ReactNode } from "react";

type StatusTone = "green" | "amber" | "rose" | "slate" | "sky";

const statusToneClass: Record<StatusTone, string> = {
  green: "border-emerald-200 bg-emerald-50 text-emerald-700",
  amber: "border-amber-200 bg-amber-50 text-amber-700",
  rose: "border-rose-200 bg-rose-50 text-rose-700",
  slate: "border-slate-200 bg-slate-50 text-slate-600",
  sky: "border-sky-200 bg-sky-50 text-sky-700",
};

export function statusTone(status?: string): StatusTone {
  if (!status) return "slate";
  if (["active", "approved", "completed", "published", "pass"].includes(status)) return "green";
  if (["pending", "running", "created"].includes(status)) return "amber";
  if (["inactive", "disabled", "failed", "blocked", "rejected", "deleted"].includes(status)) return "rose";
  return "slate";
}

export function StatusBadge({ children, tone = "slate" }: { children: ReactNode; tone?: StatusTone }) {
  return (
    <span
      className={`inline-flex h-6 max-w-full items-center border px-2 text-xs font-medium ${statusToneClass[tone]}`}
      style={{ borderRadius: 999 }}
    >
      <span className="truncate">{children}</span>
    </span>
  );
}

export function AdminMetric({
  label,
  value,
  detail,
  density = "default",
}: {
  label: string;
  value: ReactNode;
  detail?: string;
  density?: "default" | "compact";
}) {
  const compact = density === "compact";
  return (
    <div className={`border border-slate-200 bg-white ${compact ? "px-3 py-2" : "p-3"}`} style={{ borderRadius: 8 }}>
      <div className="text-xs font-semibold uppercase tracking-normal text-slate-500">{label}</div>
      <div className={`mt-1 truncate font-semibold text-slate-950 ${compact ? "text-lg" : "text-xl"}`}>{value}</div>
      {detail ? <div className="mt-1 truncate text-xs text-slate-500">{detail}</div> : null}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export function EmptyState({ title, description }: { title: string; description?: string }) {
  return (
    <div className="border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600" style={{ borderRadius: 8 }}>
      <div className="font-semibold text-slate-800">{title}</div>
      {description ? <div className="mt-1 text-xs text-slate-500">{description}</div> : null}
    </div>
  );
}

export function formatAdminDate(value?: string | null) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}
