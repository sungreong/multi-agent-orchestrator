import { Archive, CheckCircle2, Clock3, PencilLine } from "lucide-react";

const studioSections = [
  { id: "drafts", label: "내 초안", icon: PencilLine },
  { id: "review", label: "배포 예정", icon: Clock3 },
  { id: "published", label: "운영 중", icon: CheckCircle2 },
  { id: "inactive", label: "비활성", icon: Archive },
] as const;

type Section = (typeof studioSections)[number]["id"];

type Props = {
  active: Section;
  counts: Record<Section, number>;
  onSelect: (section: Section) => void;
};

export function StudioSections({ active, counts, onSelect }: Props) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 xl:grid-cols-4" role="group" aria-label="에이전트 상태">
      {studioSections.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          className={`button min-h-11 min-w-0 justify-between ${active === id ? "button-primary" : ""}`}
          aria-pressed={active === id}
          onClick={() => onSelect(id)}
        >
          <span className="inline-flex items-center gap-2">
            <Icon size={16} className="hidden sm:block" /> {label}
          </span>
          <span className="text-xs tabular-nums">{counts[id]}</span>
        </button>
      ))}
    </div>
  );
}
