import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

type Props = {
  title: string;
  subtitle: string;
  open: boolean;
  children: ReactNode;
  onClose: () => void;
};

export function AgentStudioDetailModal({ title, subtitle, open, children, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-5">
      <button className="absolute inset-0 cursor-default bg-slate-950/35" aria-label="Agent 상세 창 닫기" onClick={onClose} />
      <section
        className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-[90rem] min-h-0 flex-col overflow-hidden border border-slate-200 bg-white shadow-xl"
        style={{ borderRadius: 8 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-studio-detail-title"
      >
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h3 id="agent-studio-detail-title" className="truncate text-lg font-semibold text-slate-950">
              {title}
            </h3>
            <p className="mt-1 truncate text-xs text-slate-500">{subtitle}</p>
          </div>
          <button className="button h-9 w-9 shrink-0 px-0" type="button" aria-label="닫기" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </section>
    </div>
  );
}
