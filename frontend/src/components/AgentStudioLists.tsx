import { AgentIcon } from "./AgentIcon";
import { Maximize2, Minimize2 } from "lucide-react";
import { useState } from "react";
import { PaginationControls } from "./PaginationControls";
import { usePagination } from "../hooks/usePagination";
import type { Agent, AgentVersion } from "../types/domain";
import { versionMeta } from "../pages/agentBuilderUtils";

export type ReviewItem = { agent: Agent; version: AgentVersion };

const AGENT_PAGE_SIZE_OPTIONS = [8, 12, 20, 40];
type ListDensity = "comfortable" | "compact";

export function AgentList({
  agents,
  selectedAgentId,
  selectedVersionId,
  emptyText,
  emptyAction,
  versionForAgent,
  badge,
  onSelect,
}: {
  agents: Agent[];
  selectedAgentId: string | null;
  selectedVersionId: string | null;
  emptyText: string;
  emptyAction?: React.ReactNode;
  versionForAgent: (agent: Agent) => AgentVersion | undefined;
  badge: (version: AgentVersion | undefined, agent: Agent) => string;
  onSelect: (agent: Agent, version: AgentVersion | undefined) => void;
}) {
  const [density, setDensity] = useState<ListDensity>("comfortable");
  const { currentPage, pageSize, pagedItems, setPage, setPageSize, total } = usePagination(agents, {
    initialPageSize: 8,
    resetKey: `${agents.length}:${emptyText}`,
  });
  const compact = density === "compact";

  if (!agents.length) return <EmptyState text={emptyText} action={emptyAction} />;
  return (
    <AgentListFrame
      itemLabel="에이전트"
      total={total}
      page={currentPage}
      pageSize={pageSize}
      density={density}
      onDensityChange={setDensity}
      onPageChange={setPage}
      onPageSizeChange={setPageSize}
    >
        {pagedItems.map((agent) => {
          const version = versionForAgent(agent);
          const isSelected = selectedAgentId === agent.id && selectedVersionId === (version?.id ?? null);
          return (
            <AgentButton
              key={`${agent.id}-${version?.id ?? "agent"}`}
              agent={agent}
              version={version}
              selected={isSelected}
              badge={badge(version, agent)}
              compact={compact}
              onClick={() => onSelect(agent, version)}
            />
          );
        })}
    </AgentListFrame>
  );
}

export function ReviewList({
  items,
  selectedAgentId,
  selectedVersionId,
  emptyText = "검토 중인 배포 예정 항목이 없습니다.",
  emptyAction,
  onSelect,
}: {
  emptyText?: string;
  emptyAction?: React.ReactNode;
  items: ReviewItem[];
  selectedAgentId: string | null;
  selectedVersionId: string | null;
  onSelect: (agent: Agent, version: AgentVersion) => void;
}) {
  const [density, setDensity] = useState<ListDensity>("comfortable");
  const { currentPage, pageSize, pagedItems, setPage, setPageSize, total } = usePagination(items, {
    initialPageSize: 8,
    resetKey: String(items.length),
  });
  const compact = density === "compact";

  if (!items.length) return <EmptyState text={emptyText} action={emptyAction} />;
  return (
    <AgentListFrame
      itemLabel="검토 항목"
      total={total}
      page={currentPage}
      pageSize={pageSize}
      density={density}
      onDensityChange={setDensity}
      onPageChange={setPage}
      onPageSizeChange={setPageSize}
    >
        {pagedItems.map(({ agent, version }) => (
          <AgentButton
            key={`${agent.id}-${version.id}`}
            agent={agent}
            version={version}
            selected={selectedAgentId === agent.id && selectedVersionId === version.id}
            badge="검토 중"
            compact={compact}
            onClick={() => onSelect(agent, version)}
          />
        ))}
    </AgentListFrame>
  );
}

function EmptyState({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div
      className="grid justify-items-start gap-3 border border-dashed border-slate-300 p-4 text-sm text-slate-500"
      style={{ borderRadius: 6 }}
      role="status"
    >
      <span>{text}</span>
      {action}
    </div>
  );
}

function AgentListFrame({
  itemLabel,
  total,
  page,
  pageSize,
  density,
  children,
  onDensityChange,
  onPageChange,
  onPageSizeChange,
}: {
  itemLabel: string;
  total: number;
  page: number;
  pageSize: number;
  density: ListDensity;
  children: React.ReactNode;
  onDensityChange: (density: ListDensity) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}) {
  const compact = density === "compact";
  return (
    <div className="grid min-h-0 gap-2">
      <div
        className="flex flex-wrap items-center justify-between gap-2 border border-slate-200 bg-slate-50/80 px-2 py-2 text-xs text-slate-500"
        style={{ borderRadius: 8 }}
      >
        <span className="font-medium text-slate-600">
          {itemLabel} {total}개
        </span>
        <button
          className={`button h-8 px-2 text-xs ${compact ? "button-primary" : ""}`}
          aria-pressed={compact}
          title={compact ? "기본 간격으로 보기" : "간결한 목록으로 보기"}
          onClick={() => onDensityChange(compact ? "comfortable" : "compact")}
        >
          {compact ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
          {compact ? "기본 보기" : "간결 보기"}
        </button>
      </div>
      <div
        className={`grid min-h-0 content-start overflow-y-auto pr-1 ${compact ? "gap-1" : "gap-2"}`}
        style={{
          maxHeight: compact
            ? "clamp(18rem, calc(100dvh - 29rem), 36rem)"
            : "clamp(16rem, calc(100dvh - 31rem), 32rem)",
        }}
      >
        {children}
      </div>
      <PaginationControls
        itemLabel={itemLabel}
        page={page}
        pageSize={pageSize}
        pageSizeOptions={AGENT_PAGE_SIZE_OPTIONS}
        total={total}
        variant="compact"
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}

function AgentButton({
  agent,
  version,
  selected,
  badge,
  compact,
  onClick,
}: {
  agent: Agent;
  version?: AgentVersion;
  selected: boolean;
  badge: string;
  compact: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-pressed={selected}
      className={`flex w-full min-w-0 items-center gap-3 border bg-white text-left hover:bg-slate-50 ${
        compact ? "p-2 text-xs" : "p-3 text-sm"
      } ${
        selected ? "border-slate-900 ring-1 ring-slate-900" : "border-slate-200"
      }`}
      title={`${agent.name} · ${versionMeta(version)}`}
      style={{ borderRadius: 6 }}
      onClick={onClick}
    >
      <AgentIcon name={agent.name} small={compact} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="break-keep font-semibold [overflow-wrap:anywhere]">{agent.name}</div>
            {!compact ? <div className="mt-1 break-words text-xs text-slate-600">{agent.short_description || "설명 없음"}</div> : null}
          </div>
          <span
            className={`shrink-0 border border-slate-200 bg-slate-50 text-slate-600 ${
              compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs"
            }`}
            style={{ borderRadius: 999 }}
          >
            {badge}
          </span>
        </div>
        <div className={`break-words text-xs text-slate-600 ${compact ? "mt-1" : "mt-2"}`}>{versionMeta(version)}</div>
      </div>
    </button>
  );
}
