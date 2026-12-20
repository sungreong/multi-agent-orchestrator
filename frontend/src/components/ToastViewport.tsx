import { AlertCircle, ArrowRight, CheckCircle2, Info, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect } from "react";
import { useToastStore } from "../stores/toastStore";
import type { Toast } from "../stores/toastStore";

const kindConfig = {
  success: {
    icon: CheckCircle2,
    iconClassName: "text-emerald-600",
    borderClassName: "border-l-emerald-500",
  },
  info: {
    icon: Info,
    iconClassName: "text-sky-600",
    borderClassName: "border-l-sky-500",
  },
  warning: {
    icon: AlertCircle,
    iconClassName: "text-amber-600",
    borderClassName: "border-l-amber-500",
  },
  error: {
    icon: AlertCircle,
    iconClassName: "text-rose-600",
    borderClassName: "border-l-rose-500",
  },
} satisfies Record<Toast["kind"], { icon: LucideIcon; iconClassName: string; borderClassName: string }>;

export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts);

  if (!toasts.length) return null;

  return (
    <div
      className="pointer-events-none fixed right-4 top-[6.5rem] z-50 md:top-4 grid w-[min(24rem,calc(100vw-2rem))] gap-2"
      aria-live="polite"
      aria-atomic="true"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useToastStore((state) => state.dismiss);
  const config = kindConfig[toast.kind];
  const Icon = config.icon;

  useEffect(() => {
    if (toast.durationMs === 0) return;
    const timeout = window.setTimeout(() => dismiss(toast.id), toast.durationMs ?? 4500);
    return () => window.clearTimeout(timeout);
  }, [dismiss, toast.durationMs, toast.id]);

  function runAction() {
    dismiss(toast.id);
    toast.action?.onClick();
  }

  return (
    <div
      className={`pointer-events-auto border border-l-4 bg-white p-3 shadow-lg ${config.borderClassName}`}
      role={toast.kind === "error" ? "alert" : "status"}
      style={{ borderRadius: 8 }}
    >
      <div className="flex items-start gap-3">
        <Icon className={`mt-0.5 shrink-0 ${config.iconClassName}`} size={18} />
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-semibold text-slate-900">{toast.title}</div>
          {toast.message ? <div className="mt-1 break-words text-sm text-slate-600">{toast.message}</div> : null}
          {toast.action ? (
            <button className="button mt-3 h-8 px-2 text-xs" onClick={runAction}>
              {toast.action.label}
              <ArrowRight size={14} />
            </button>
          ) : null}
        </div>
        <button
          className="flex h-7 w-7 shrink-0 items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          onClick={() => dismiss(toast.id)}
          title="알림 닫기"
          aria-label="알림 닫기"
          style={{ borderRadius: 6 }}
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
