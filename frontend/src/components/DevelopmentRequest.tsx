import { ClipboardCopy, Download, FilePenLine, X } from "lucide-react";
import { categories, similarRequests, type Ticket } from "../pages/requestBoard";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { useRef, useState } from "react";
import type { AgentVersion } from "../types/domain";
import type { AgentTestRunLog } from "../hooks/useAgentStudioTestLogs";

type Context = {
  name: string;
  version: Pick<AgentVersion, "id" | "version_number" | "tools">;
  log?: AgentTestRunLog;
};

export function requestTemplate({ name, version, log }: Context) {
  const tools = version.tools.map(tool => tool.name + " v" + tool.version_number);
  return [
    "# 개발 요청 · " + name + " v" + version.version_number,
    "", "## 요청 내용", "- 유형 (기능 개선 / 오류 수정 / 도구 추가) ", "- 필요한 업무와 이유 ", "",
    "## 재현 방법", "- 입력 예시 ", "- 현재 결과 ", "- 기대 결과 ", "",
    "## 완료 기준", "- [ ] ", "",
    "## 작성 시점의 참고 정보",
    "- 저장된 초안의 연결 도구 · " + (tools.join(", ") || "없음"),
    log ? "- 최근 테스트 · " + log.startedAt + " · " + (log.status === "success" ? "실행 완료" : "실행 오류")
      + " · " + log.durationMs + "ms" : "- 이 브라우저에 이 버전의 테스트 기록이 없습니다.",
  ].join("\n");
}

export function DevelopmentRequest({ userId, ...context }: Context & { userId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const key = "studio-request:" + userId + ":" + context.version.id;
  const [text, setText] = useState("");
  const client = useQueryClient();
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("feature");
  const [shared, setShared] = useState(false);
  const [summary, setSummary] = useState("");
  const [opened, setOpened] = useState(false);
  const publicBoard = useQuery({
    queryKey: ["development-requests", "/api/request-board", userId],
    queryFn: () => apiFetch<Ticket[]>("/api/request-board"),
    enabled: opened && title.trim().length >= 2, staleTime: 30000,
  });
  const similar = similarRequests(title, publicBoard.data ?? []);
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [status, setStatus] = useState("");
  function open() {
    setOpened(true);
    setReceipt("");
    setShared(false);
    try {
      setCategory(sessionStorage.getItem(key + ":category") ?? "feature");
      setTitle(sessionStorage.getItem(key + ":title") ?? "");
      setText(sessionStorage.getItem(key) ?? requestTemplate(context));
      setStatus("");
    } catch {
      setText(requestTemplate(context));
      setStatus("임시 저장을 사용할 수 없습니다. 닫기 전에 파일로 저장하세요.");
    }
    dialog.current?.showModal();
  }
  function update(value: string) {
    setText(value);
    try {
      sessionStorage.setItem(key, value);
      setStatus("이 탭에 임시 저장됨");
    } catch {
      setStatus("임시 저장 실패 · 닫기 전에 파일로 저장하세요.");
    }
  }
  async function submit() {
    if (!title.trim() || !text.trim() || sending) return;
    setSending(true);
    setStatus("");
    try {
      const ticket = await apiFetch<{ id: string }>("/api/development-requests", {
        method: "POST", body: JSON.stringify({ version_id: context.version.id, title, category, body: text, public_summary: shared ? summary : null }),
      });
      setReceipt(ticket.id);
      setSummary("");
      try {
        sessionStorage.removeItem(key);
        sessionStorage.removeItem(key + ":title");
        sessionStorage.removeItem(key + ":category");
      } catch { /* The server already accepted the ticket. */ }
      void client.invalidateQueries({ queryKey: ["development-requests"] });
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "접수하지 못했습니다. 잠시 후 다시 시도하세요.");
    } finally {
      setSending(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("요청서를 복사했습니다.");
    } catch {
      setStatus("복사할 수 없습니다. 내용을 선택해 복사하거나 파일로 저장하세요.");
    }
  }
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    link.download = "개발요청-v" + context.version.version_number + ".md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return <>
    <button type="button" className="button" onClick={open}><FilePenLine size={15}/>개발 요청서 작성</button>
    <dialog ref={dialog} onClose={() => setOpened(false)} aria-label="개발 요청서 작성" onKeyDown={event => event.stopPropagation()} onCancel={event => { if (sending) event.preventDefault(); }}
      className="m-auto w-[min(42rem,94vw)] rounded-xl border border-slate-200 bg-white p-5 shadow-xl backdrop:bg-slate-950/40">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">개발 요청서 작성</h3>
        <button className="button" disabled={sending} onClick={() => dialog.current?.close()} aria-label="요청서 닫기"><X size={16}/></button>
      </div>
      {receipt ? <div className="grid gap-4 py-4" role="status">
        <strong>개발 요청을 접수했습니다 · #{receipt.slice(0, 8)}</strong>
        <p>내 개발 요청에서 담당자와 진행 상황을 확인할 수 있습니다.</p>
        <a href="/studio/requests?scope=mine" target="_blank" rel="noopener" className="button button-primary">내 개발 요청 열기 (새 탭)</a>
      </div> : <fieldset disabled={sending} className="min-w-0">
      <p className="my-3 text-sm leading-6 text-slate-600">
        운영자와 관리자가 요청 제목과 내용을 확인합니다. 민감한 정보는 지워 주세요. 개발 요청은 운영 배포와 별도로 처리됩니다.
      </p>
      <label className="mb-2 flex items-center gap-3 text-sm">요청 유형
        <select className="input min-w-0 flex-1" value={category} onChange={e => {
          setCategory(e.target.value);
          try { sessionStorage.setItem(key + ":category", e.target.value); } catch { setStatus("유형 임시 저장 실패"); }
        }}>{Object.entries(categories).filter(([k]) => k !== "question").map(([k, label]) =>
          <option key={k} value={k}>{label}</option>)}</select>
      </label>
      <input className="input mb-2 w-full" aria-label="개발 요청 제목" placeholder="요청 제목 · 예) 규정 답변에 근거 조항 표시"
        maxLength={120} value={title} onChange={e => {
          setTitle(e.target.value);
          try { sessionStorage.setItem(key + ":title", e.target.value); } catch { setStatus("제목 임시 저장 실패"); }
        }} />
      {!!similar.length && <div className="mb-2 grid gap-1 rounded-lg bg-slate-50 p-2 text-xs">
        <strong>비슷한 공개 요청 · 새 탭에서 확인</strong>
        {similar.map(row => <a key={row.id} className="truncate text-indigo-700 underline" target="_blank"
          rel="noopener" href={"/studio/requests?post=" + row.id}>{row.title}</a>)}
      </div>}
      <label className="my-2 flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)}/>공동 게시판에 공개
      </label>
      {shared && <div className="mb-3 rounded-lg bg-indigo-50 p-3 text-sm">
        로그인한 모든 사용자가 제목, 유형, 작성자 이름, 공개 요약과 진행 상황을 봅니다. 아래 원본 요청서와 처리 메모는 공개되지 않습니다.
        <textarea aria-label="공개 요약" className="input mt-2 min-h-20 w-full" maxLength={1200}
          value={summary} onChange={e => setSummary(e.target.value)} placeholder="공유할 요구사항만 간단히 적어 주세요."/>
      </div>}
      <label className="text-xs text-slate-600" htmlFor="private-request">원본 요청서 · 본인, 운영자, 관리자만 열람</label>
      <textarea id="private-request" aria-label="개발 요청서 내용" maxLength={20000} className="input h-[40dvh] w-full font-mono text-sm leading-6"
        value={text} onChange={e => update(e.target.value)} />
      <div role="status" className="my-2 text-xs text-slate-600">
        {status || (text === requestTemplate(context) ? "양식에 요청 내용을 작성하고 제목을 입력하세요." : "")}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button className="button mr-auto" onClick={() => {
          if (window.confirm("작성 내용을 지우고 최근 테스트 기준으로 다시 작성할까요?")) update(requestTemplate(context));
        }}>양식 초기화</button>
        <button className="button" disabled={!text.trim()} onClick={copy}><ClipboardCopy size={15}/>복사</button>
        <button className="button" disabled={!text.trim()} onClick={download}><Download size={15}/>Markdown 저장</button>
        <button className="button button-primary" disabled={!title.trim() || !text.trim() || (shared && !summary.trim()) || text === requestTemplate(context)}
          onClick={submit}>{sending ? "접수 중…" : "개발 요청 접수"}</button>
      </div>
      </fieldset>}
    </dialog>
  </>;
}
