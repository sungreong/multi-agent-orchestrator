import { History, Star, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api/client";

type Feedback = {
  id: string;
  run_id: string;
  rating: number;
  comment: string;
  created_at: string;
  updated_at: string;
};

type HistoryItem = Feedback & { input_message: string; answer_preview: string };

const MAX_COMMENT = 1000;
const btn =
  "inline-flex h-8 items-center gap-1.5 border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-slate-300 disabled:opacity-50";

export function AnswerFeedback({ runId }: { runId: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!runId || !open) return;
    setBusy(true);
    setError("");
    let cancelled = false;
    apiFetch<Feedback | null>(`/api/runs/${runId}/feedback`)
      .then((value) => {
        if (cancelled) return;
        setFeedback(value);
        setRating(value?.rating ?? 0);
        setComment(value?.comment ?? "");
      })
      .catch((e) => { if (!cancelled) setError(errorMessage(e)); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => {
      cancelled = true;
    };
  }, [runId, open]);

  async function submit(nextRating: number, nextComment: string) {
    setBusy(true);
    setError("");
    try {
      const saved = await apiFetch<Feedback>(`/api/runs/${runId}/feedback`, {
        method: "PUT",
        body: JSON.stringify({ rating: nextRating, comment: nextComment }),
      });
      setFeedback(saved);
      setRating(saved.rating);
      setComment(saved.comment);
      await loadHistory();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/api/runs/${runId}/feedback`, { method: "DELETE" });
      setFeedback(null);
      setRating(0);
      setComment("");
      await loadHistory();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function loadHistory() {
    try {
      setHistory(await apiFetch<HistoryItem[]>("/api/answer-feedback?limit=100"));
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  function openDialog() {
    setOpen(true);
    dialogRef.current?.showModal();
    void loadHistory();
  }

  return (
    <>
      <button type="button" className="chat-action" title="답변 평가" aria-label="답변 평가" aria-haspopup="dialog" onClick={openDialog}><Star size={17} fill={feedback ? "currentColor" : "none"} /></button>
      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        aria-label="답변 평가"
        className="m-auto w-[min(560px,92vw)] border border-slate-200 bg-white p-0 text-sm text-slate-900 backdrop:bg-slate-950/45"
        style={{ borderRadius: 8 }}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 className="text-sm font-semibold">답변 평가</h2>
          <button className={btn} style={{ borderRadius: 8 }} onClick={() => dialogRef.current?.close()} aria-label="닫기" type="button">
            <X size={14} />
          </button>
        </div>
        <div className="grid gap-3 px-4 py-3">
          <div className="text-xs text-slate-600">
            {rating ? `현재 평점: ${rating}점` : "별점을 먼저 선택하세요."}
          </div>
          <div>        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            className="p-2 text-amber-500 disabled:opacity-50"
            disabled={busy}
            onClick={() => setRating(value)}
            aria-label={`${value}점 평가`}
            aria-pressed={rating === value}
            title={`${value}점`}
            type="button"
          >
            <Star size={20} fill={value <= rating ? "currentColor" : "none"} />
          </button>
        ))}
</div>
          <textarea disabled={busy}
            className="min-h-24 border border-slate-200 p-2 text-sm"
            style={{ borderRadius: 8 }}
            maxLength={MAX_COMMENT}
            placeholder="이 답변에 대한 의견을 남겨 주세요. (선택)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            aria-label="평가 코멘트"
          />
          {error ? <p className="text-xs text-red-600" role="alert">{error}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <button className={btn} style={{ borderRadius: 8 }} disabled={busy || !rating} onClick={() => void submit(rating, comment)} type="button">
              저장
            </button>
            <button className={btn} style={{ borderRadius: 8 }} disabled={busy || !feedback} onClick={() => void remove()} type="button">
              평가 삭제
            </button>
            <span className="text-xs text-slate-500">{comment.length}/{MAX_COMMENT}</span>
          </div>
          <div className="border-t border-slate-200 pt-3">
            <h3 className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold">
              <History size={14} /> 내 평가 기록
            </h3>
            <ul className="grid max-h-60 gap-2 overflow-y-auto">
              {open && history === null ? <li className="text-xs text-slate-500">불러오는 중...</li> : null}
              {history?.length === 0 ? <li className="text-xs text-slate-500">평가 기록이 없습니다.</li> : null}
              {history?.map((item) => (
                <li key={item.id} className="border border-slate-200 p-2 text-xs" style={{ borderRadius: 8 }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-amber-600">{"★".repeat(item.rating)}{"☆".repeat(5 - item.rating)}</span>
                    <time className="text-slate-500" dateTime={item.updated_at}>
                      {new Date(item.updated_at).toLocaleString("ko-KR")}
                    </time>
                  </div>
                  <p className="mt-1 truncate text-slate-600" title={item.input_message}>질문: {item.input_message}</p>
                  <p className="truncate text-slate-600" title={item.answer_preview}>답변: {item.answer_preview}</p>
                  {item.comment ? <p className="mt-1 whitespace-pre-wrap break-words text-slate-900">{item.comment}</p> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </dialog>
    </>
  );
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "요청 처리에 실패했습니다.";
}
