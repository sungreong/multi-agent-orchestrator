import { useQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { useRef, useState } from "react";
import { listAdminAuditLogs } from "../../api/endpoints";
import type { ToolSummary } from "../../types/domain";
import { documentDate } from "../DocumentLabels";

const fields: Record<string, string> = {
  name: "이름", description: "설명", script_code: "코드", input_schema_json: "입력 형식",
  test_cases_json: "테스트", status: "상태", timeout_seconds: "제한 시간", package_names: "패키지",
  tool_type: "종류", group_name: "그룹", execution_strategy: "실행 방식",
};

export function ToolHistory({ tool }: { tool: ToolSummary }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const logs = useQuery({
    queryKey: ["tool-history", tool.id, tool.version_number],
    queryFn: () => listAdminAuditLogs({ since_days: 90, entity_type: "tool", entity_id: tool.id, limit: 200 }),
    enabled: open,
  });
  return <>
    <button className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap font-medium text-teal-800 hover:underline"
      aria-label={tool.name + " 버전 이력"} onClick={() => { setOpen(true); dialog.current?.showModal(); }}>
      <History size={15}/> v{tool.version_number} 이력
    </button>
    <dialog ref={dialog} aria-label="도구 버전 이력" onClose={() => setOpen(false)}
      className="m-auto w-[min(94vw,34rem)] rounded-xl bg-white p-5 text-left text-slate-900 shadow-lg backdrop:bg-slate-900/40">
      <header className="flex items-center justify-between gap-2">
        <h3 className="break-all text-lg font-bold">{tool.name} · v{tool.version_number}</h3>
        <button className="button" onClick={() => dialog.current?.close()} aria-label="이력 닫기"><X size={16}/></button>
      </header>
      <p className="my-3 text-sm text-slate-600">최근 90일간의 도구 변경 기록 · 최대 200건</p>
      {logs.isPending ? <p role="status">이력을 불러오는 중…</p> : logs.isError ?
        <button className="button" onClick={() => void logs.refetch()}>이력 다시 불러오기</button> :
        !logs.data.length ? <p>이 기간에 기록된 변경이 없습니다.</p> :
        <ol className="divide-y">{logs.data.map(log => {
          const { before, after, changed_fields } = log.metadata_json;
          const old = (before as ToolSummary | undefined)?.version_number;
          const next = (after as ToolSummary | undefined)?.version_number;
          return <li className="grid gap-1 py-3 text-sm" key={log.id}>
            <strong>{old && old !== next ? "v" + old + " → " : ""}{next ? "v" + next : ""} · {
              log.action === "tool.created" ? "등록" : log.action === "tool.updated" ? "수정" :
              log.action === "tool.deleted" ? "삭제" : log.action}</strong>
            <span className="text-xs text-slate-600">{documentDate(log.created_at)}</span>
            {Array.isArray(changed_fields) && <span>{changed_fields.map(f => fields[f] ?? f).join(", ")}</span>}
          </li>;
        })}</ol>}
    </dialog>
  </>;
}
