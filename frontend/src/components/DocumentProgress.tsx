import { Check, CircleAlert, Search } from "lucide-react";
import type { StreamEvent } from "../pages/chatStreamEvents";

const steps: Record<string, string> = {
  search: "키워드 검색", list_documents: "문서 목록 확인", list_headings: "목차 확인",
  read_document: "원문 읽기", read_lines: "해당 줄 읽기", find_related: "연관 문서 탐색",
  list_document_versions: "문서 버전 목록 조회", read_document_version: "과거 버전 읽기",
  compare_document_versions: "문서 버전 비교", search_document_history: "변경 이력 검색",
  get_document_at_date: "날짜별 배포본 확인",
  compare_documents: "문서 비교", verify_evidence: "인용문 대조",
};

export function DocumentProgress({ events }: { events: StreamEvent[] }) {
  const docs = events.filter(e => (e.tool_type === "rag" || e.tool_type === "grep") &&
    (e.event === "tool.started" || e.event === "tool.completed"));
  const pending: StreamEvent[] = [];
  const finished: StreamEvent[] = [];
  for (const event of docs) {
    if (event.event === "tool.started") pending.push(event);
    else {
      const pos = pending.findIndex(e => e.agent_name === event.agent_name &&
        e.tool_type === event.tool_type && e.operation === event.operation);
      if (pos >= 0) pending.splice(pos, 1);
      finished.push(event);
    }
  }
  if (!docs.length) return null;
  return (
    <div className="mt-3 border-t border-slate-200 pt-2 text-xs leading-5" role="status">
      <strong>문서 조사 · {finished.length}건 처리</strong>
      <ol className="mt-1 space-y-1">
        {[...finished, ...pending].slice(-5).map((e, i) => {
          const running = e.event === "tool.started";
          const failed = e.ok === false || e.verified === false;
          const Icon = running ? Search : failed ? CircleAlert : Check;
          const label = e.tool_type === "rag" ? "관련 문단 검색" : steps[e.operation ?? "search"] ?? "문서 조회";
          const status = running ? "진행 중" : e.ok === false ? "실패" : e.verified === false ? "불일치"
            : e.verified === true ? "일치" : e.match_count !== undefined ? e.match_count + "건" : "완료";
          return <li className="flex items-center gap-2" key={e.seq ?? i}>
            <Icon size={14} aria-hidden className={failed ? "text-amber-800" : "text-teal-800"} />
            <span>{label} · {status}</span>
          </li>;
        })}
      </ol>
    </div>
  );
}
