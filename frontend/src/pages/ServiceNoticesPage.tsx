import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { apiFetch } from "../api/client";
import { useAuthStore } from "../stores/authStore";
import { date } from "./requestBoard";

const types = { outage: "장애 안내", maintenance: "점검", update: "업데이트" };
type Notice = { id: string; category: keyof typeof types; title: string; body: string; created_at: string };

export default function ServiceNoticesPage({ manage = false }: { manage?: boolean }) {
  const admin = useAuthStore(s => manage && (s.user?.role === "admin" || s.user?.role === "operator"));
  const query = useQuery({ queryKey: ["service-notices"], queryFn: () => apiFetch<Notice[]>("/api/service-notices"), refetchInterval: 30000 });
  const [category, setCategory] = useState("outage");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(id?: string) {
    if (!window.confirm(id ? "이 공지를 내릴까요?" : "모든 로그인 사용자가 볼 수 있도록 게시할까요?")) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/admin/service-notices" + (id ? "/" + id : ""), id ? {method: "DELETE"} :
        {method: "POST", body: JSON.stringify({category, title, body})});
      if (!id) { setTitle(""); setBody(""); }
      await query.refetch();
    } catch (e) { setError(e instanceof Error ? e.message : "저장하지 못했습니다."); }
    finally { setBusy(false); }
  }
  return <section className="mx-auto grid max-w-4xl grid-cols-1 gap-4">
    <h1 className="text-xl font-semibold">서비스 공지</h1>
    {admin && <details className="panel p-4"><summary className="cursor-pointer font-semibold">공지 작성</summary>
      <fieldset disabled={busy} className="mt-3 grid min-w-0 gap-3">
        <p className="text-sm">전체 사용자에게 공개됩니다. 신고자 정보와 내부 메모를 제외하세요.</p>
        <select aria-label="공지 유형" className="input" value={category} onChange={e => setCategory(e.target.value)}>
          {Object.entries(types).map(([key,v]) => <option key={key} value={key}>{v}</option>)}
        </select>
        <input className="input" aria-label="공지 제목" value={title} maxLength={120} placeholder="공지 제목" onChange={e => setTitle(e.target.value)}/>
        <textarea className="input min-h-32" aria-label="공지 내용" value={body} maxLength={3000} placeholder="공지 내용" onChange={e => setBody(e.target.value)}/>
        <button className="button button-primary justify-self-end" disabled={!title.trim() || !body.trim()} onClick={() => save()}>공지 게시</button>
      </fieldset></details>}
    {(error || query.isError) && <p role="alert">{error || "공지를 불러오지 못했습니다."}</p>}
    {query.data?.map(n => <article key={n.id} className="panel grid gap-3 break-words p-4">
      <span className="text-sm text-slate-600">{types[n.category]} · {date(n.created_at)}</span>
      <h2 className="font-semibold">{n.title}</h2>
      <p className="whitespace-pre-wrap text-sm leading-6">{n.body}</p>
      {admin && <button className="button justify-self-end" disabled={busy} onClick={() => save(n.id)}>공지 내리기</button>}
    </article>)}
    {!query.data?.length && query.isSuccess && <p className="panel p-6 text-sm text-slate-600">게시된 공지가 없습니다.</p>}
  </section>;
}
