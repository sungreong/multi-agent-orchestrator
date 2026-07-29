import { BookOpen, FileText, MessageSquare, Plus, Search, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { getRuntimeSettings, listHubAgents, listMineAgents } from "../api/endpoints";
import { useSelectedAgentsStore } from "../stores/selectedAgentsStore";
import { useToastStore } from "../stores/toastStore";
import { useAuthStore } from "../stores/authStore";
import { PaginationControls } from "../components/PaginationControls";
import type { AgentCard } from "../types/domain";
import { formatVersionStatus } from "./agentBuilderUtils";
import {
  agentCardMeta,
  agentSearchValues,
  agentSelectionLabel,
  toHubAgentCard,
  toMyAgentCard,
} from "./agentCardUtils";

type Props = {
  onOpenChat?: () => void;
};

type HubSection = "common" | "mine";

const SECTION_META: Record<HubSection, { label: string; description: string; empty: string }> = {
  common: {
    label: "공통 Hub",
    description: "검토가 끝난 공식 에이전트를 팀 공통 조합으로 사용합니다.",
    empty: "사용 가능한 공통 Hub 에이전트가 없습니다.",
  },
  mine: {
    label: "내 작업",
    description: "Studio에서 만든 초안과 내 게시본을 공통 Hub와 분리해 실행합니다.",
    empty: "아직 실행 가능한 내 초안이 없습니다. Studio에서 에이전트를 만들면 여기에 표시됩니다.",
  },
};

export function AgentHubPage({ onOpenChat }: Props) {
  const userId = useAuthStore((state) => state.user?.id);
  const {
    data: hubData = [],
    error: hubError,
    isLoading: isHubLoading,
    isSuccess: isHubSuccess,
  } = useQuery({
    queryKey: ["hub-agents", userId],
    queryFn: listHubAgents,
    enabled: Boolean(userId),
  });
  const {
    data: mineData = [],
    error: mineError,
    isLoading: isMineLoading,
    isSuccess: isMineSuccess,
  } = useQuery({
    queryKey: ["mine-agents", userId],
    queryFn: listMineAgents,
    enabled: Boolean(userId),
  });
  const [query, setQuery] = useState("");
  const [activeSection, setActiveSection] = useState<HubSection>("common");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(8);
  const selected = useSelectedAgentsStore((state) => state.selected);
  const add = useSelectedAgentsStore((state) => state.add);
  const remove = useSelectedAgentsStore((state) => state.remove);
  const setSelected = useSelectedAgentsStore((state) => state.setSelected);
  const maxSelectedAgents = useSelectedAgentsStore((state) => state.maxSelectedAgents);
  const setMaxSelectedAgents = useSelectedAgentsStore((state) => state.setMaxSelectedAgents);
  const showToast = useToastStore((state) => state.show);
  const { data: runtimeSettings } = useQuery({ queryKey: ["runtime-settings"], queryFn: getRuntimeSettings });
  const commonAgents = useMemo(() => hubData.map(toHubAgentCard), [hubData]);
  const myAgents = useMemo(
    () => mineData.map(toMyAgentCard).filter((agent): agent is AgentCard => Boolean(agent)),
    [mineData],
  );
  const allAgents = useMemo(() => [...commonAgents, ...myAgents], [commonAgents, myAgents]);
  const activeAgents = activeSection === "common" ? commonAgents : myAgents;
  const selectedVersionIds = new Set(selected.map((agent) => agent.version_id));
  const normalizedQuery = query.trim().toLowerCase();
  const visibleAgents = normalizedQuery
    ? activeAgents.filter((agent) =>
        [...agentSearchValues(agent), capabilityLabel(agent)].some((value) =>
          value.toLowerCase().includes(normalizedQuery),
        ),
      )
    : activeAgents;
  const pageCount = Math.max(1, Math.ceil(visibleAgents.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedAgents = visibleAgents.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const isLoading = activeSection === "common" ? isHubLoading : isMineLoading;
  const activeError = activeSection === "common" ? hubError : mineError;
  const activeMeta = SECTION_META[activeSection];

  useEffect(() => {
    setPage(1);
  }, [activeSection, normalizedQuery, pageSize, visibleAgents.length]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  useEffect(() => {
    if (!isHubSuccess || !isMineSuccess || !selected.length) return;
    const availableVersionIds = new Set(allAgents.map((agent) => agent.version_id));
    const nextSelected = selected.filter((agent) => availableVersionIds.has(agent.version_id));
    if (nextSelected.length !== selected.length) {
      setSelected(nextSelected);
    }
  }, [allAgents, isHubSuccess, isMineSuccess, selected, setSelected]);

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
    showToast({
      kind: "success",
      title: `${agent.name} 추가됨`,
      message: `채팅에 ${selected.length + 1}/${maxSelectedAgents}개 에이전트가 선택되었습니다.`,
      action: getChatAction(),
    });
  }

  function removeAgentFromChat(agent: AgentCard) {
    remove(agent.version_id);
    const nextCount = selected.filter((item) => item.version_id !== agent.version_id).length;
    showToast({
      kind: "info",
      title: `${agent.name} 해제됨`,
      message: `현재 ${nextCount}/${maxSelectedAgents}개 에이전트가 선택되어 있습니다.`,
    });
  }

  return (
    <section className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold">Agent Hub</h2>
            <span className="border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600" style={{ borderRadius: 999 }}>
              공통 {commonAgents.length}
            </span>
            <span className="border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800" style={{ borderRadius: 999 }}>
              내 작업 {myAgents.length}
            </span>
          </div>
          <div className="mt-1 text-sm text-slate-500">공식 Hub와 개인 초안을 분리해 채팅 조합을 만듭니다.</div>
        </div>
        <div className="search-field w-full sm:w-80">
          <Search className="search-field-icon" size={16} />
          <input
            className="input search-field-input"
            placeholder="이름, 역할, 상태 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex border border-slate-200 bg-slate-50 p-1" role="tablist" aria-label="Agent Hub 분류" style={{ borderRadius: 8 }}>
          <SectionButton
            active={activeSection === "common"}
            count={commonAgents.length}
            icon={<BookOpen size={15} />}
            label="공통 Hub"
            onClick={() => setActiveSection("common")}
          />
          <SectionButton
            active={activeSection === "mine"}
            count={myAgents.length}
            icon={<FileText size={15} />}
            label="내 작업"
            onClick={() => setActiveSection("mine")}
          />
        </div>
        <div className="text-xs text-slate-500">{activeMeta.description}</div>
      </div>

      <div className="border border-slate-200 bg-white p-3 shadow-sm" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold">선택 {selected.length}/{maxSelectedAgents}</div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {selected.length ? (
                selected.map((agent) => (
                  <span
                    key={agent.version_id}
                    className="inline-flex max-w-72 items-center gap-1.5 border border-slate-200 bg-slate-50 py-1 pl-2 pr-1 text-xs text-slate-700"
                    style={{ borderRadius: 999 }}
                  >
                    <span className="truncate">{agentSelectionLabel(agent)}</span>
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
            <button className="button button-primary h-9" disabled={!selected.length} onClick={onOpenChat}>
              <MessageSquare size={16} /> 채팅으로 이동
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{activeMeta.label}</div>
          <div className="mt-1 text-xs text-slate-500">
            {normalizedQuery ? `검색 결과 ${visibleAgents.length}개` : `${activeAgents.length}개 사용 가능`}
          </div>
        </div>
      </div>

      {activeError ? (
        <div className="panel p-4 text-sm text-rose-700">
          {activeError instanceof Error ? activeError.message : "에이전트를 불러오지 못했습니다."}
        </div>
      ) : null}
      {isLoading ? <div className="panel p-4">불러오는 중...</div> : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {pagedAgents.map((agent) => {
          const isSelected = selectedVersionIds.has(agent.version_id);
          const tags = capabilityTags(agent);
          return (
            <article
              key={`${agent.source ?? "hub"}-${agent.version_id}`}
              className={`flex min-h-40 flex-col justify-between border bg-white p-4 shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-50 ${
                isSelected ? "border-slate-900 ring-1 ring-slate-900" : "border-slate-200"
              }`}
              style={{ borderRadius: 8 }}
            >
              <div className="min-w-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold">{agent.name}</h3>
                    <p className="mt-1 line-clamp-2 text-sm leading-5 text-slate-600">{agent.short_description}</p>
                  </div>
                  <span className={statusBadgeClass(agent)} style={{ borderRadius: 999 }}>
                    {agentCardMeta(agent)}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600"
                      style={{ borderRadius: 999 }}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
              <button
                className={`button mt-4 h-9 w-full ${isSelected ? "border-slate-900 bg-slate-900 text-white hover:bg-slate-800" : ""}`}
                onClick={() => toggleAgentInChat(agent)}
                title={isSelected ? "채팅에서 해제" : "채팅에 추가"}
                aria-label={isSelected ? "채팅에서 해제" : "채팅에 추가"}
              >
                {isSelected ? <X size={16} /> : <Plus size={16} />}
                {isSelected ? "해제" : "추가"}
              </button>
            </article>
          );
        })}
      </div>
      {!activeError && !isLoading && !visibleAgents.length ? (
        <div className="panel p-4 text-sm text-slate-500">
          {normalizedQuery ? "검색 결과가 없습니다." : activeMeta.empty}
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

function SectionButton({
  active,
  count,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  count: number;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`inline-flex h-8 items-center gap-1.5 px-3 text-sm font-medium transition-colors ${
        active ? "bg-white text-slate-950 shadow-sm" : "text-slate-600 hover:bg-white/70 hover:text-slate-950"
      }`}
      onClick={onClick}
      role="tab"
      aria-selected={active}
      style={{ borderRadius: 6 }}
    >
      {icon}
      {label}
      <span className="text-xs text-slate-500">{count}</span>
    </button>
  );
}

function capabilityLabel(agent: AgentCard) {
  return capabilityTags(agent).join(" ");
}

function capabilityTags(agent: AgentCard) {
  const text = `${agent.name} ${agent.short_description}`.toLowerCase();
  if (agent.source === "mine") {
    const status = formatVersionStatus(agent.lifecycle_status ?? "");
    if (status) return ["내 작업", status];
    return ["내 작업"];
  }
  if (text.includes("회의")) return ["회의록", "액션"];
  if (text.includes("코드")) return ["리뷰", "체크리스트"];
  if (text.includes("문서") || text.includes("markdown")) return ["문서", "Markdown"];
  if (text.includes("계산") || text.includes("숫자")) return ["계산", "검산"];
  if (text.includes("제품") || text.includes("기획")) return ["제품", "요구사항"];
  return ["공식"];
}

function statusBadgeClass(agent: AgentCard) {
  const base = "inline-block max-w-40 shrink-0 truncate border px-2 py-1 text-xs font-medium";
  if (agent.source !== "mine") return `${base} border-slate-200 bg-slate-50 text-slate-600`;
  if (agent.lifecycle_status === "draft") return `${base} border-amber-200 bg-amber-50 text-amber-800`;
  return `${base} border-emerald-200 bg-emerald-50 text-emerald-700`;
}
