import { MoreHorizontal } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export type StudioMenuAction = {
  id: string;
  label: string;
  icon: ReactNode;
  title?: string;
  disabled?: boolean;
  hidden?: boolean;
  onSelect: () => void;
};

export function AgentStudioActionsMenu({ label = "선택 항목 작업", actions }: { label?: string; actions: StudioMenuAction[] }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const visibleActions = actions.filter((action) => !action.hidden);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!visibleActions.length) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        className="button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        <MoreHorizontal size={16} /> {label}
      </button>
      {open ? (
        <div
          id={menuId}
          role="group"
          aria-label={label}
          className="absolute right-0 z-30 mt-1 grid min-w-44 gap-1 border border-slate-200 bg-white p-1 shadow-lg"
          style={{ borderRadius: 8 }}
        >
          {visibleActions.map((action) => (
            <button
              key={action.id}
              type="button"
              className="button justify-start border-transparent"
              disabled={action.disabled}
              title={action.title}
              onClick={() => {
                setOpen(false);
                action.onSelect();
              }}
            >
              {action.icon} {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
