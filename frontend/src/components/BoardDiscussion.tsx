import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ThumbsUp } from "lucide-react";
import { useState } from "react";
import { apiFetch } from "../api/client";
import { date, type Ticket } from "../pages/requestBoard";

type Comment = { id: string; author: string; body: string; created_at: string };

export function BoardDiscussion({ ticket, reply = false }: { ticket: Ticket; reply?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const url = "/api/request-board/" + ticket.id;
  const comments = useQuery({ queryKey: ["development-requests", "comments", ticket.id], enabled: !reply,
    queryFn: () => apiFetch<Comment[]>(url + "/comments"), refetchInterval: 30000 });
  async function send(kind: "liked" | "watching" | "message") {
    setBusy(true);
    setError("");
    try {
      if (kind === "message") {
        await apiFetch(url + (reply ? "/reply" : "/comments"), { method: "POST",
          body: JSON.stringify({ body: text, revision: reply ? ticket.revision : undefined }) });
        setText("");
      } else {
        await apiFetch(url + "/reaction", { method: "PUT", body: JSON.stringify({ kind, enabled: !ticket[kind] }) });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장하지 못했습니다.");
    } finally {
      await client.invalidateQueries({ queryKey: ["development-requests"] });
      setBusy(false);
    }
  }
  return <fieldset disabled={busy} className="grid min-w-0 gap-3 border-t border-slate-200 pt-4">
    {!reply && <>
      {ticket.body === undefined && <div className="flex flex-wrap gap-2">
        <button className="button aria-pressed:bg-indigo-50 aria-pressed:text-indigo-800" aria-pressed={!!ticket.liked}
          onClick={() => send("liked")}><ThumbsUp size={15}/>공감 {ticket.likes}</button>
        <button className="button aria-pressed:bg-indigo-50 aria-pressed:text-indigo-800" aria-pressed={!!ticket.watching}
          onClick={() => send("watching")}><Bell size={15}/>{ticket.watching ? "관심 해제" : "관심 등록"}</button>
      </div>}
      <h3 className="text-sm font-semibold">공개 댓글 {comments.data?.length ?? 0}</h3>
      {comments.isError && <p role="alert">댓글을 불러오지 못했습니다.</p>}
      {comments.data?.map(c => <div key={c.id} className="text-sm">
        <strong>{c.author}</strong> <span className="text-xs text-slate-500">{date(c.created_at)}</span>
        <p className="whitespace-pre-wrap break-words">{c.body}</p>
      </div>)}
    </>}
    <label className="grid gap-1 text-sm">{reply ? "질문자에게 보낼 답변" : "공개 댓글 작성 · 로그인한 사용자가 볼 수 있습니다."}
      <textarea className="input min-h-20" maxLength={2000} value={text} onChange={e => setText(e.target.value)}
        placeholder={reply ? "답변을 보내면 문의가 완료됩니다." : "추가로 필요한 기능이나 사용 사례를 남겨 주세요."}/>
    </label>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <button className="button button-primary justify-self-end" disabled={!text.trim()} onClick={() => send("message")}>
      {reply ? "답변 보내고 완료" : "댓글 등록"}
    </button>
  </fieldset>;
}
