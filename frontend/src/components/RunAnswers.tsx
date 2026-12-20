import { useRef, useState } from "react";
import { Columns2, X } from "lucide-react";
import { getRunTrace } from "../api/endpoints";
import type { RunTrace } from "../types/domain";

export function usageLabel(data: Record<string, unknown>) {
  if (typeof data.output_tokens !== "number") return "";
  const cost = data.estimated_output_usd;
  return "출력 약 " + data.output_tokens.toLocaleString() + " 토큰" +
    (typeof cost === "number" ? " · 예상 $" + cost.toFixed(6) : "");
}

const labels: Record<string, string> = {
  completed: "완료", failed: "실패", skipped: "미선택", cancelled: "취소", running: "실행 중", pending: "대기",
};

export function RunAnswers({ runId, onRetry }: {
  runId: string;
  onRetry: (ids: string[], question: string) => boolean;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [trace, setTrace] = useState<RunTrace>();
  const [error, setError] = useState(false);
  async function show() {
    modal.current?.showModal();
    setTrace(undefined);
    setError(false);
    try {
      setTrace(await getRunTrace(runId));
    } catch {
      setError(true);
    }
  }
  function retry(ids: string[]) {
    if (trace && onRetry(ids, trace.run.input_message)) modal.current?.close();
  }
  const failed = trace?.agents.filter(a => a.status === "failed").map(a => a.agent_version_id) ?? [];
  return <>
    <button className="chat-action" type="button" aria-haspopup="dialog" onClick={show}><Columns2 size={16} /> 답변 비교</button>
    <dialog ref={modal} aria-label="에이전트별 답변" className="m-auto max-h-[88dvh] w-[min(94vw,1080px)] rounded-xl p-4 text-sm text-slate-800 backdrop:bg-slate-950/40">
      <header className="mb-3 flex items-center justify-between">
        <strong>에이전트별 답변</strong>
        <button className="button" type="button" aria-label="닫기" onClick={() => modal.current?.close()}><X size={16} /></button>
      </header>
      {error ? <p role="alert">실행 기록을 가져올 수 없습니다.</p> : !trace ? "불러오는 중…" :
        trace.run.status === "blocked" ? "차단된 답변은 표시할 수 없습니다." : <>
        <p className="mb-3 text-xs text-slate-600">{usageLabel(trace.steps.find(s => s.step_type === "usage")?.metadata_json ?? {})}</p>
        {failed.length > 1 && <button className="button mb-3" onClick={() => retry(failed)}>실패한 {failed.length}명만 다시 선택</button>}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,290px),1fr))] items-start gap-3">
          {trace.agents.map(agent => {
            const id = agent.agent_version_id;
            const steps = trace.steps.filter(step => step.agent_version_id === id);
            const answer = steps.find(step => step.step_type === "worker");
            const task = answer?.metadata_json.central_task as { question?: string } | undefined;
            const review = steps.find(step => step.step_type === "critique");
            return <section key={id} className="min-w-0 rounded-lg border p-3">
              <h3 className="break-words font-semibold">{String(agent.snapshot_json.agent_name ?? "에이전트")} · {labels[agent.status] ?? agent.status}</h3>
              {task?.question && <details className="mt-2 break-words text-xs text-slate-600"><summary>위임된 질문</summary>{task.question}</details>}
              <p className="my-3 whitespace-pre-wrap break-words">{answer?.output_text || "저장된 답변이 없습니다."}</p>
              {review && <details className="mb-3 whitespace-pre-wrap break-words"><summary>상호 검토</summary>{review.output_text}</details>}
              <button type="button" className="button text-xs" onClick={() => retry([id])}>이 에이전트로 질문 불러오기</button>
            </section>;
          })}
        </div>
      </>}
    </dialog>
  </>;
}
