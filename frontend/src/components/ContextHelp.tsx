import { CircleHelp, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { MouseEvent } from "react";
import { useMemo, useState } from "react";
import { listHelpGuides } from "../api/endpoints";

type HelpLabelProps = {
  label: string;
  guideKey: string;
};

export function HelpLabel({ label, guideKey }: HelpLabelProps) {
  return (
    <span className="label inline-flex items-center gap-1.5">
      {label}
      <HelpGuideIcon guideKey={guideKey} />
    </span>
  );
}

export function HelpGuideIcon({ guideKey }: { guideKey: string }) {
  const [open, setOpen] = useState(false);
  const { data: guides = [] } = useQuery({
    queryKey: ["help-guides"],
    queryFn: listHelpGuides,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
  const guide = useMemo(() => guides.find((item) => item.guide_key === guideKey), [guideKey, guides]);
  if (!guide) return null;

  function toggleHelp(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    setOpen((value) => !value);
  }

  function closeHelp(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
  }

  return (
    <span className="relative inline-flex">
      <button
        type="button"
        className="inline-flex h-5 w-5 items-center justify-center border border-slate-200 bg-white text-slate-500 hover:border-slate-400 hover:text-slate-950"
        style={{ borderRadius: 999 }}
        title={guide.title}
        aria-label={`${guide.title} 도움말`}
        onClick={toggleHelp}
      >
        <CircleHelp size={13} />
      </button>
      {open ? (
        <span
          className="absolute left-0 top-6 z-30 grid w-80 max-w-[calc(100vw-2rem)] gap-2 border border-slate-200 bg-white p-3 text-left text-xs font-normal text-slate-600 shadow-lg"
          style={{ borderRadius: 8 }}
          role="dialog"
          aria-label={guide.title}
        >
          <span className="flex items-start justify-between gap-2">
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-950">{guide.title}</span>
              <span className="mt-0.5 block text-[11px] text-slate-500">{guide.category}</span>
            </span>
            <button
              type="button"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center text-slate-500 hover:text-slate-950"
              aria-label="도움말 닫기"
              onClick={closeHelp}
            >
              <X size={14} />
            </button>
          </span>
          <span className="block whitespace-pre-line leading-5">{guide.body}</span>
          {guide.examples_json.length ? (
            <span className="grid gap-1 border-t border-slate-100 pt-2">
              <span className="font-semibold text-slate-800">예시</span>
              {guide.examples_json.map((example) => (
                <span key={example} className="block rounded bg-slate-50 px-2 py-1 text-slate-600">
                  {example}
                </span>
              ))}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
