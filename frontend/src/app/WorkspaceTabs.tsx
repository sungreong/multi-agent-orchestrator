import type { User } from "../types/domain";
import { Activity, Blocks, MessagesSquare, ShieldCheck } from "lucide-react";
import type { MouseEvent } from "react";
import { canEnter, type Area } from "./workspaceNavigation";

export function followLink(event: MouseEvent<HTMLAnchorElement>, open: () => void) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  open();
}

const allAreas = [
  { id: "operations", label: "사용", icon: MessagesSquare },
  { id: "development", label: "개발·테스트", icon: Blocks },
  { id: "management", label: "운영 관리", icon: Activity },
  { id: "admin", label: "시스템 관리", icon: ShieldCheck },
] as const;

export function WorkspaceTabs({ area, role, signups, hrefFor, compact = false, onChange, pending, requests }: {
  area: Area; hrefFor: (area: Area) => string; role: User["role"]; signups: number; compact?: boolean; onChange: (area: Area) => void; pending: number; requests: number;
}) {
  const areas = allAreas.filter(item => canEnter(item.id, role));
  return <div role="tablist" aria-label="작업 영역" aria-orientation={compact ? "vertical" : "horizontal"}
    className={`grid rounded-xl bg-slate-200/80 p-1 ${compact ? "grid-cols-1" : areas.length === 4 ? "min-w-0 flex-1 grid-cols-2" : areas.length === 3 ? "min-w-0 flex-1 grid-cols-3" : "min-w-0 flex-1 grid-cols-2"}`}>
    {areas.map(({ id, label, icon: Icon }, index) => (
      <a href={hrefFor(id)} key={id} id={id + "-tab"} role="tab" aria-selected={area === id} aria-controls={id + "-panel"}
        aria-label={label} title={label} tabIndex={area === id ? 0 : -1}
        className="relative flex min-h-10 items-center justify-center gap-1 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-950 focus-visible:outline-indigo-600 aria-selected:bg-white aria-selected:text-indigo-800 aria-selected:shadow-sm"
        onClick={event => followLink(event, () => onChange(id))}
        onKeyDown={event => {
          const arrows = compact ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
          const next = event.key === "Home" ? 0 : event.key === "End" ? areas.length - 1 :
            arrows.includes(event.key) ? (index + (event.key === arrows[0] ? -1 : 1) + areas.length) % areas.length : -1;
          if (next < 0) return;
          event.preventDefault();
          onChange(areas[next].id);
          event.currentTarget.parentElement?.querySelectorAll("a")[next].focus();
        }}>
        <Icon size={16} className={compact ? "" : areas.length === 3 ? "hidden" : "hidden min-[380px]:block"}/>
        {!compact && label}
        {((id === "admin" && signups > 0) || (id === "management" && pending > 0) || (id === "development" && requests > 0)) && area !== id &&
          <span className="absolute right-1 top-1 size-2 rounded-full bg-amber-500" title={`알림 ${id === "admin" ? signups : id === "management" ? pending : requests}건`}/>}
      </a>
    ))}
  </div>;
}
