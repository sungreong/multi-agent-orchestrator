import { Bot, Calculator, ChartColumn, ClipboardList, Code2, FileSearch, Languages, MessagesSquare, PenLine } from "lucide-react";

const roles = [
  [/회의|meeting|minutes/i, MessagesSquare, "bg-teal-50 text-teal-800"],
  [/계약|문서|정책|법률|document|contract/i, FileSearch, "bg-indigo-50 text-indigo-700"],
  [/코드|개발|code|debug/i, Code2, "bg-violet-50 text-violet-700"],
  [/데이터|분석|통계|data|analytics/i, ChartColumn, "bg-sky-50 text-sky-800"],
  [/계산|검산|숫자|math/i, Calculator, "bg-emerald-50 text-emerald-800"],
  [/기획|계획|일정|plan/i, ClipboardList, "bg-amber-50 text-amber-800"],
  [/번역|translate/i, Languages, "bg-cyan-50 text-cyan-800"],
  [/작성|글쓰기|writer/i, PenLine, "bg-rose-50 text-rose-800"],
] as const;

export function AgentIcon({ name, small = false }: { name: string; small?: boolean }) {
  const role = roles.find(([pattern]) => pattern.test(name));
  const Icon = role?.[1] ?? Bot;
  return (
    <span aria-hidden="true" className={`inline-grid shrink-0 place-items-center ${small ? "size-7 rounded-lg" : "size-10 rounded-xl"} ${role?.[2] ?? "bg-slate-100 text-slate-700"}`}>
      <Icon size={small ? 16 : 21} strokeWidth={1.8} />
    </span>
  );
}
