import { IncidentReport } from "../components/IncidentReport";
import { HubInquiry } from "../components/HubInquiry";
import { AgentIcon } from "../components/AgentIcon";
import { MessageSquare, Plus, Search, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { getRuntimeSettings, listHubAgents } from "../api/endpoints";
import { useSelectedAgentsStore } from "../stores/selectedAgentsStore";
import { useToastStore } from "../stores/toastStore";
import { useAuthStore } from "../stores/authStore";
import { PaginationControls } from "../components/PaginationControls";
import { HubSavedCombos } from "../components/HubSavedCombos";
import type { AgentCard } from "../types/domain";

import {
  agentCardMeta,
  agentSearchValues,
  agentSelectionLabel,
  toHubAgentCard,

} from "./agentCardUtils";

type Props = {
  onOpenChat?: () => void;
};

export function AgentHubPage({ onOpenChat }: Props) {
  const userId = useAuthStore((state) => state.user?.id);
  const {
    data: hubData = [],
    error: hubError,
    isLoading,
    isSuccess: isHubSuccess,
  } = useQuery({
    queryKey: ["hub-agents", userId],
    queryFn: listHubAgents,
    enabled: Boolean(userId),
    staleTime: 30_000,
  });
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);
  const selected = useSelectedAgentsStore((state) => state.selected);
  const add = useSelectedAgentsStore((state) => state.add);
  const remove = useSelectedAgentsStore((state) => state.remove);
  const setSelected = useSelectedAgentsStore((state) => state.setSelected);
  const maxSelectedAgents = useSelectedAgentsStore((state) => state.maxSelectedAgents);
  const setMaxSelectedAgents = useSelectedAgentsStore((state) => state.setMaxSelectedAgents);
  const showToast = useToastStore((state) => state.show);
  const { data: runtimeSettings } = useQuery({ queryKey: ["runtime-settings"], queryFn: getRuntimeSettings, staleTime: 30_000 });
  const commonAgents = useMemo(() => hubData.map(toHubAgentCard), [hubData]);
  const selectedVersionIds = new Set(selected.map((agent) => agent.version_id));
  const normalizedQuery = query.trim().toLowerCase();
  const visibleAgents = normalizedQuery
    ? commonAgents.filter((agent) =>
        [...agentSearchValues(agent), capabilityLabel(agent)].some((value) =>
          value.toLowerCase().includes(normalizedQuery),
        ),
      )
    : commonAgents;
  const pageCount = Math.max(1, Math.ceil(visibleAgents.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedAgents = visibleAgents.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => {
    setPage(1);
  }, [normalizedQuery, pageSize, visibleAgents.length]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  useEffect(() => {
    if (runtimeSettings?.max_selected_agents) {
      setMaxSelectedAgents(runtimeSettings.max_selected_agents);
    }
  }, [runtimeSettings?.max_selected_agents, setMaxSelectedAgents]);

  function getChatAction() {
    return onOpenChat
      ? {
          label: "채팅으로 이동",
          onClick: onOpenChat,
        }
      : undefined;
  }

  function toggleAgentInChat(agent: AgentCard) {
    if (selectedVersionIds.has(agent.version_id)) {
      removeAgentFromChat(agent);
      return;
    }

    addAgentToChat(agent);
  }

  function addAgentToChat(agent: AgentCard) {
    if (selectedVersionIds.has(agent.version_id)) {
      showToast({
        kind: "info",
        title: "이미 채팅에 추가됨",
        message: `현재 ${selected.length}/${maxSelectedAgents}개 에이전트가 선택되어 있습니다.`,
        action: getChatAction(),
      });
      return;
    }

    if (selected.length >= maxSelectedAgents) {
      showToast({
        kind: "warning",
        title: `최대 ${maxSelectedAgents}개까지 선택할 수 있어요`,
        message: "Chat에서 에이전트를 제거한 뒤 다시 추가하세요.",
        action: getChatAction(),
        durationMs: 6000,
      });
      return;
    }

    add(agent);
  }

  function removeAgentFromChat(agent: AgentCard) {
    remove(agent.version_id);
  }

  function restoreCombo(agents: AgentCard[], info: { name: string; missing: number }) {
    if (!agents.length) {
      showToast({
        kind: "warning",
        title: `${info.name} 조합을 불러올 수 없어요`,
        message: "사용할 수 있는 에이전트가 남아 있지 않습니다.",
      });
      return;
    }
    setSelected(agents);
    if (!info.missing) return;
    showToast({
      kind: "warning",
      title: `${info.name} 조합 적용`,
      message: `사용할 수 없는 ${info.missing}개는 제외했습니다.`,
      action: getChatAction(),
    });
  }

  return (
    <section className="grid w-full min-w-0 max-w-full gap-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 className="min-w-0 text-xl font-semibold">Agent Hub</h2>
        <div className="search-field w-full min-w-0 sm:w-80">
          <Search className="search-field-icon" size={16} />
          <input
            className="input search-field-input min-w-0"
            placeholder="이름, 역할, 상태 검색"
            aria-label="에이전트 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      <p className="text-sm text-slate-600">현재 배포된 에이전트 {commonAgents.length}개 · 초안은 Studio에서 테스트할 수 있습니다.</p>

      <div className="grid min-w-0 gap-2 border border-slate-200 bg-white p-3 shadow-sm" style={{ borderRadius: 8 }}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <div role="status" className="text-sm font-semibold">선택 {selected.length}/{maxSelectedAgents}</div>
            <div className="mt-1 flex min-w-0 flex-wrap gap-1.5">
              {selected.length ? (
                selected.map((agent) => (
                  <span
                    key={agent.version_id}
                    className="inline-flex max-w-full min-w-0 items-center gap-1.5 border border-slate-200 bg-slate-50 py-1 pl-2 pr-1 text-xs text-slate-700"
                    style={{ borderRadius: 999 }}
                  >
                    <span className="min-w-0 truncate" title={agentSelectionLabel(agent)}>{agentSelectionLabel(agent)}</span>
                    <button
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-slate-400 hover:text-slate-900"
                      title={`${agent.name} 해제`}
                      aria-label={`${agent.name} 해제`}
                      onClick={() => removeAgentFromChat(agent)}
                    >
                      <X size={13} />
                    </button>
                  </span>
                ))
              ) : (
                <span className="text-xs text-slate-500">아직 선택된 에이전트가 없습니다.</span>
              )}
            </div>
          </div>
          {onOpenChat ? (
            <button className="button button-primary h-9 w-full shrink-0 sm:w-auto" disabled={!selected.length} onClick={onOpenChat}>
              <MessageSquare size={16} /> 채팅으로 이동
            </button>
          ) : null}
        </div>
        <HubSavedCombos
          userId={userId}
          selected={selected}
          accessible={commonAgents}
          ready={isHubSuccess}
          maxSelected={maxSelectedAgents}
          onRestore={restoreCombo}
        />
      </div>

      {normalizedQuery ? <div className="text-xs text-slate-500">검색 결과 {visibleAgents.length}개</div> : null}

      {hubError ? (
        <div className="panel p-4 text-sm text-rose-700">
          {hubError instanceof Error ? hubError.message : "에이전트를 불러오지 못했습니다."}
        </div>
      ) : null}
      {isLoading ? <div className="panel p-4">불러오는 중...</div> : null}
      <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {pagedAgents.map((agent) => {
          const isSelected = selectedVersionIds.has(agent.version_id);
          const tags = capabilityTags(agent);
          return (
            <article
              key={`${agent.source ?? "hub"}-${agent.version_id}`}
              className={`flex min-h-40 min-w-0 flex-col justify-between border bg-white p-4 shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-50 ${
                isSelected ? "border-slate-900 ring-1 ring-slate-900" : "border-slate-200"
              }`}
              style={{ borderRadius: 8 }}
            >
              <div className="min-w-0">
                <div className="mb-3 flex items-center gap-3">
                  <AgentIcon name={agent.name} />
                  <h3 className="min-w-0 break-keep font-semibold leading-snug [overflow-wrap:anywhere]">{agent.name}</h3>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((tag, index) => (
                    <span
                      key={tag}
                      className={`max-w-full truncate border px-2 py-1 text-xs font-semibold ${
                        index === 0 ? "border-slate-300 bg-slate-100 text-slate-800" : "border-slate-200 bg-white text-slate-600"
                      }`}
                      style={{ borderRadius: 999 }}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
                <p className="mt-2 break-keep text-sm leading-5 text-slate-600 [overflow-wrap:anywhere]">{agent.short_description}</p>
                <div className="mt-2 truncate text-xs text-slate-600" title={agentCardMeta(agent)}>
                  {agentCardMeta(agent)}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
              <HubInquiry agent={agent}/>
              <IncidentReport agent={agent}/>
              <button
                className={`button mt-4 h-9 flex-1 ${isSelected ? "border-slate-900 bg-slate-900 text-white hover:bg-slate-800" : ""}`}
                onClick={() => toggleAgentInChat(agent)}
                title={isSelected ? "채팅에서 해제" : "채팅에 추가"}
                aria-label={agent.name + (isSelected ? " 채팅에서 해제" : " 채팅에 추가")}
                aria-pressed={isSelected}
              >
                {isSelected ? <X size={16} /> : <Plus size={16} />}
                {isSelected ? "해제" : "추가"}
              </button>
              </div>
            </article>
          );
        })}
      </div>
      {!hubError && !isLoading && !visibleAgents.length ? (
        <div className="panel p-4 text-sm text-slate-500">
          {normalizedQuery ? "검색 결과가 없습니다." : "아직 배포된 에이전트가 없습니다."}
        </div>
      ) : null}
      <PaginationControls
        itemLabel="에이전트"
        page={currentPage}
        pageSize={pageSize}
        pageSizeOptions={[8, 12, 24]}
        total={visibleAgents.length}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />
    </section>
  );
}

function capabilityLabel(agent: AgentCard) {
  return capabilityTags(agent).join(" ");
}

function capabilityTags(agent: AgentCard) {
  const text = `${agent.name} ${agent.short_description}`.toLowerCase();
  if (text.includes("회의")) return ["회의록", "액션"];
  if (text.includes("계약")) return ["계약 검토"];
  if (text.includes("데이터")) return ["데이터 분석"];
  if (text.includes("코드")) return ["리뷰", "체크리스트"];
  if (text.includes("문서") || text.includes("markdown")) return ["문서", "Markdown"];
  if (text.includes("계산") || text.includes("숫자")) return ["계산", "검산"];
  if (text.includes("제품") || text.includes("기획")) return ["제품", "요구사항"];
  return ["공식"];
}
