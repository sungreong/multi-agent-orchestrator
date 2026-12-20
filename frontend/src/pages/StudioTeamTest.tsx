import { runStudioTest } from "../api/workspaceRuns";
import { useQuery } from "@tanstack/react-query";
import { FlaskConical, ListTree, Play, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api/client";
import { getRuntimeSettings, listHubAgents, listMineAgents } from "../api/endpoints";
import { MarkdownViewer } from "../components/MarkdownViewer";
import { RunTraceModal } from "../components/RunTraceModal";
import { useAuthStore } from "../stores/authStore";
import type { AgentCard } from "../types/domain";
import { toHubAgentCard, toMyAgentCard } from "./agentCardUtils";

function versionName(agent: AgentCard) {
  return agent.name + (agent.source === "mine" ? " · 초안 v" : " · 배포 v") + agent.version_number;
}

export function StudioTeamTest() {
  const userId = useAuthStore(s => s.user?.id);
  const drafts = useQuery({ queryKey: ["mine-agents"], queryFn: listMineAgents });
  const hub = useQuery({ queryKey: ["hub-agents", userId], queryFn: listHubAgents });
  const settings = useQuery({ queryKey: ["runtime-settings"], queryFn: getRuntimeSettings });
  const limit = settings.data?.max_selected_agents ?? 5;
  const [ids, setIds] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [input, setInput] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [runId, setRunId] = useState("");
  const [trace, setTrace] = useState(false);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const own = (drafts.data ?? []).map(toMyAgentCard)
    .filter((a): a is AgentCard => a?.lifecycle_status === "draft");
  const released = (hub.data ?? []).map(toHubAgentCard);
  const all = [...own, ...released];
  const selected = ids.map(id => all.find(a => a.version_id === id));
  const ready = !busy && !!input.trim() && ids.length > 0 && ids.length <= limit && selected.every(Boolean);
  const repeated = new Set(selected.map(a => a?.agent_id)).size < ids.length;

  function toggle(id: string) {
    setIds(prev => prev.includes(id) ? prev.filter(key => key !== id) : [...prev, id]);
  }

  async function test(compare: boolean) {
    if (!ready || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setRunId("");
    setResult("");
    setError("");
    setSubmitted(selected.map(a => versionName(a!)).join(" / ") + " — " + input.trim());
    try {
      await runStudioTest({
        input_message: input.trim(), selected_agent_version_ids: ids,
        execution_mode: ids.length === 1 ? "single_agent" : compare ? "compare_mode" : "auto_graph",
      }, (event, data) => {
        if (event === "run.created") setRunId(String(data.run_id));
        if (event === "token.delta") setResult(prev => prev + String(data.token ?? ""));
        if (event === "run.completed") setResult(String(data.final_answer ?? ""));
        if (event === "guardrail.blocked" || event === "run.failed") {
          setResult("");
          setError(data.status === "cancelled" ? "테스트를 중지했습니다." : "테스트가 중단됐습니다. 실행 기록을 확인하세요.");
        }
      }, { signal: abort.signal });
    } catch (e) {
      setError(abort.signal.aborted ? "테스트를 중지했습니다." : e instanceof Error ? e.message : "테스트에 실패했습니다.");
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  return <section className="grid min-w-0 gap-4 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
    <div className="panel min-w-0 self-start p-4">
      <h2 className="flex items-center gap-2 font-semibold"><FlaskConical size={17}/>테스트할 버전 {ids.length}/{limit}</h2>
      <input type="search" aria-label="테스트 버전 검색" className="input my-3 w-full" placeholder="이름으로 검색"
        value={search} onChange={e => setSearch(e.target.value)}/>
      <div className="max-h-[42dvh] overflow-y-auto lg:max-h-[60dvh]">
        {[own, released].map((list, index) => {
          const items = list.filter(a => a.name.toLowerCase().includes(search.trim().toLowerCase()));
          const query = index ? hub : drafts;
          return <fieldset key={index} disabled={busy} className="mb-3 grid min-w-0 gap-1">
            <legend className="mb-1 text-xs font-semibold text-slate-600">{index ? "현재 배포본" : "내가 저장한 초안"}</legend>
            {items.map(a => <label key={a.version_id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm hover:bg-slate-50 has-[:checked]:bg-indigo-50">
              <input type="checkbox" checked={ids.includes(a.version_id)}
                disabled={!ids.includes(a.version_id) && ids.length >= limit} onChange={() => toggle(a.version_id)}/>
              <span className="min-w-0 break-words">{versionName(a)}</span>
            </label>)}
            {!items.length && <p className="py-2 text-sm text-slate-500">{query.isLoading ? "불러오는 중…" : query.isError ? "목록을 불러오지 못했습니다." : search ? "검색 결과가 없습니다." : index ? "배포본이 없습니다." : "에이전트를 저장하면 여기에 표시됩니다."}</p>}
          </fieldset>;
        })}
      </div>
    </div>
    <div className="grid min-w-0 content-start gap-3">
      <div className="panel grid min-w-0 gap-3 p-4">
        <h2 className="font-semibold">팀 테스트</h2>
        <p className="text-sm leading-6 text-slate-600">매번 새 질문으로 시작합니다. 일반 대화와 개인 메모리는 사용하지 않습니다. 실제 도구가 실행될 수 있으며 테스트 기록은 남습니다.</p>
        {ids.length > 0 && <div className="flex flex-wrap gap-2">{ids.map((id, i) =>
          <button key={id} disabled={busy} onClick={() => toggle(id)} className="flex max-w-full items-center gap-2 rounded-md border p-2 text-xs">
            <span className="truncate">{selected[i] ? versionName(selected[i]!) : "사용 불가"}</span><X size={14}/><span className="sr-only">제거</span>
          </button>)}</div>}
        <label className="text-sm font-medium">테스트 질문
          <textarea value={input} onChange={e => setInput(e.target.value)} disabled={busy} maxLength={8000}
            placeholder="초안과 배포본에 같은 질문을 보내 결과를 비교해 보세요." className="input mt-1 min-h-28 w-full py-3"/>
        </label>
        {repeated && <p className="text-xs leading-5 text-slate-600">같은 에이전트의 여러 버전에 동일한 질문을 보냅니다. 각 버전은 다른 답변을 보지 않고 독립적으로 실행됩니다.</p>}
        <div className="flex flex-wrap gap-2">
          {busy ? <button className="button" onClick={() => {
            if (runId) void apiFetch("/api/runs/" + runId + "/cancel", { method: "POST" }).catch(() => setError("중지 요청을 확인하지 못했습니다."));
            controller.current?.abort();
          }}><Square size={15}/>중지</button> : <>
            {ids.length > 1 && <button className={repeated ? "button button-primary" : "button"} disabled={!ready} onClick={() => test(true)}>개별 답변 비교</button>}
            {!repeated && <button className="button button-primary" disabled={!ready} onClick={() => test(false)}>
              <Play size={15}/>{ids.length > 1 ? "협업 테스트" : "테스트 실행"}
            </button>}
          </>}
        </div>
      </div>
      {submitted && <section className="panel min-w-0 space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 role="status" className="font-semibold">{busy ? "실행 중…" : "테스트 결과"}</h3>
          {runId && !busy && <button className="button" onClick={() => setTrace(true)}><ListTree size={16}/>실행 기록</button>}
        </div>
        <p className="break-words text-sm text-slate-600">{submitted}</p>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <MarkdownViewer content={result}/>}
      </section>}
    </div>
    <RunTraceModal runId={trace ? runId : null} onClose={() => setTrace(false)}/>
  </section>;
}
