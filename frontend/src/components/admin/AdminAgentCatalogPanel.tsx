import { AlertCircle, Ban, CheckCircle2, LoaderCircle, Play, RotateCcw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { PaginationControls } from "../PaginationControls";
import { usePagination } from "../../hooks/usePagination";
import { EmptyState, StatusBadge } from "./AdminUi";
import type { Agent, AgentCard, AgentVersion } from "../../types/domain";

export type CatalogAgentTestResult = {
  agentId: string;
  agentName: string;
  input: string;
  output: string;
  status: "running" | "success" | "error";
  updatedAt: string;
};

type Props = {
  adminAgents: Agent[];
  officialAgents: AgentCard[];
  testingAgentId: string | null;
  disablingAgentId: string | null;
  reactivatingAgentId: string | null;
  testResults: Record<string, CatalogAgentTestResult>;
  canRunTest: boolean;
  onRunTest: (agent: AgentCard) => void;
  onDisable: (id: string) => void;
  onReactivate: (id: string) => void;
};

type CatalogItem = {
  agentId: string;
  versionId: string;
  name: string;
  shortDescription: string;
  modelName: string;
  versionNumber: number;
  creatorDepartment?: string | null;
  usageCount: number | string;
  isPublished: boolean;
  statusLabel: string;
  card?: AgentCard;
};

export function AdminAgentCatalogPanel({
  adminAgents,
  officialAgents,
  testingAgentId,
  disablingAgentId,
  reactivatingAgentId,
  testResults,
  canRunTest,
  onRunTest,
  onDisable,
  onReactivate,
}: Props) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const catalogItems = useMemo(() => {
    const publishedById = new Map(officialAgents.map((agent) => [agent.agent_id, agent]));
    return adminAgents
      .filter((agent) => publishedById.has(agent.id) || canReactivateHub(agent, publishedById))
      .map((agent) => toCatalogItem(agent, publishedById.get(agent.id)));
  }, [adminAgents, officialAgents]);
  const filteredAgents = useMemo(
    () =>
      catalogItems.filter((agent) => {
        if (!normalizedQuery) return true;
        return [agent.name, agent.shortDescription, agent.modelName, agent.statusLabel]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      }),
    [catalogItems, normalizedQuery],
  );
  const catalogPagination = usePagination(filteredAgents, {
    initialPageSize: 6,
    resetKey: `${normalizedQuery}|${catalogItems.length}`,
  });
  const pagedAgents = catalogPagination.pagedItems;

  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">공개 Hub 운영</h3>
          <p className="mt-1 text-sm text-slate-500">사용자에게 노출 중인 항목과 중지된 항목을 함께 관리합니다.</p>
        </div>
        <label className="search-field w-full sm:w-80">
          <Search className="search-field-icon" size={16} />
          <input
            className="input search-field-input"
            placeholder="이름, 설명, 모델 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>

      <PaginationControls
        itemLabel="Hub Agent"
        page={catalogPagination.currentPage}
        pageSize={catalogPagination.pageSize}
        pageSizeOptions={[6, 12, 24]}
        placement="top"
        variant="compact"
        total={catalogPagination.total}
        onPageChange={catalogPagination.setPage}
        onPageSizeChange={catalogPagination.setPageSize}
      />

      <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {pagedAgents.map((agent) => {
          const isTesting = testingAgentId === agent.agentId;
          const isDisabling = disablingAgentId === agent.agentId;
          const isReactivating = reactivatingAgentId === agent.agentId;
          const testDisabled = !agent.card || !canRunTest || Boolean(testingAgentId) || isDisabling || isReactivating;
          const hubActionDisabled = Boolean(disablingAgentId || reactivatingAgentId) || isTesting;
          const result = testResults[agent.agentId];
          return (
            <article key={`${agent.agentId}-${agent.versionId}`} className="border border-slate-200 bg-white p-4" style={{ borderRadius: 8 }}>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="truncate font-semibold text-slate-950">{agent.name}</h4>
                  <p className="mt-1 line-clamp-2 min-h-10 text-sm leading-5 text-slate-600">{agent.shortDescription}</p>
                </div>
                <div className="shrink-0 text-right">
                  <StatusBadge tone={agent.isPublished ? "green" : "amber"}>{agent.statusLabel}</StatusBadge>
                  <div className="mt-2 text-xs font-semibold uppercase text-slate-500">호출</div>
                  <div className="text-lg font-semibold text-slate-950 tabular-nums">{agent.usageCount}</div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
                <span>v{agent.versionNumber}</span>
                <span className="h-1 w-1 rounded-full bg-slate-300" />
                <span className="max-w-44 truncate">{agent.modelName}</span>
                {agent.creatorDepartment ? (
                  <>
                    <span className="h-1 w-1 rounded-full bg-slate-300" />
                    <span className="truncate">{agent.creatorDepartment}</span>
                  </>
                ) : null}
              </div>

              <div className="mt-4 flex justify-end gap-2">
                <button
                  className="button h-9 px-3 text-xs"
                  disabled={testDisabled}
                  title={agent.card ? (canRunTest ? "공개 중인 버전으로 테스트" : "테스트 문구를 입력하세요") : "Hub 재개 후 테스트할 수 있습니다"}
                  onClick={() => agent.card && onRunTest(agent.card)}
                >
                  <Play size={14} /> {isTesting ? "테스트 중" : "테스트"}
                </button>
                {agent.isPublished ? (
                  <button
                    className="button h-9 px-3 text-xs"
                    disabled={hubActionDisabled}
                    onClick={() => onDisable(agent.agentId)}
                  >
                    <Ban size={14} /> {isDisabling ? "처리 중" : "Hub 중지"}
                  </button>
                ) : (
                  <button
                    className="button h-9 px-3 text-xs"
                    disabled={hubActionDisabled}
                    onClick={() => onReactivate(agent.agentId)}
                  >
                    <RotateCcw size={14} /> {isReactivating ? "재개 중" : "Hub 재개"}
                  </button>
                )}
              </div>

              {result ? <CatalogTestResultView result={result} /> : null}
            </article>
          );
        })}
      </div>

      <PaginationControls
        itemLabel="Hub Agent"
        page={catalogPagination.currentPage}
        pageSize={catalogPagination.pageSize}
        pageSizeOptions={[6, 12, 24]}
        placement="bottom"
        total={catalogPagination.total}
        onPageChange={catalogPagination.setPage}
        onPageSizeChange={catalogPagination.setPageSize}
      />

      {!filteredAgents.length ? (
        <EmptyState
          title={catalogItems.length ? "검색 결과가 없습니다" : "공개 또는 중지된 에이전트가 없습니다"}
          description={catalogItems.length ? "검색어를 줄이거나 공식 Agent 탭에서 상태를 확인하세요." : "공식 Agent 탭에서 공개할 에이전트를 등록할 수 있습니다."}
        />
      ) : null}
    </section>
  );
}

function toCatalogItem(agent: Agent, card?: AgentCard): CatalogItem {
  const version = card ? undefined : displayHubVersion(agent);
  return {
    agentId: agent.id,
    versionId: card?.version_id ?? version?.id ?? agent.id,
    name: card?.name ?? agent.name,
    shortDescription: card?.short_description ?? agent.short_description,
    modelName: card?.model_name ?? version?.model_name ?? "-",
    versionNumber: card?.version_number ?? version?.version_number ?? 0,
    creatorDepartment: card?.creator_department,
    usageCount: card?.usage_count ?? "-",
    isPublished: Boolean(card),
    statusLabel: card ? "공개" : "Hub 중지",
    card,
  };
}

function displayHubVersion(agent: Agent): AgentVersion | undefined {
  return (
    agent.versions.find((version) => version.id === agent.current_published_version_id)
    ?? agent.versions.find((version) => version.lifecycle_status === "disabled")
    ?? agent.versions.find((version) => version.lifecycle_status === "published")
    ?? agent.versions[0]
  );
}

function canReactivateHub(agent: Agent, publishedById: Map<string, AgentCard>) {
  if (publishedById.has(agent.id)) return false;
  if (["archived", "deleted"].includes(agent.status)) return false;
  return agent.versions.some((version) => version.lifecycle_status === "disabled");
}

function CatalogTestResultView({ result }: { result: CatalogAgentTestResult }) {
  const isRunning = result.status === "running";
  const isSuccess = result.status === "success";
  const Icon = isRunning ? LoaderCircle : isSuccess ? CheckCircle2 : AlertCircle;
  const tone = isRunning
    ? "text-sky-700 bg-sky-50"
    : isSuccess
      ? "text-emerald-700 bg-emerald-50"
      : "text-rose-700 bg-rose-50";
  const label = isRunning ? "실행 중" : isSuccess ? "완료" : "실패";

  return (
    <section className="mt-4 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`inline-flex h-6 items-center gap-1 px-2 text-xs font-semibold ${tone}`} style={{ borderRadius: 999 }}>
            <Icon className={isRunning ? "animate-spin" : ""} size={13} />
            {label}
          </span>
          <span className="truncate text-xs font-semibold text-slate-700">최근 테스트 결과</span>
        </div>
        <span className="text-xs text-slate-400">{result.updatedAt}</span>
      </div>
      <div className="mt-3 grid gap-2 text-xs">
        <div>
          <div className="font-semibold text-slate-500">입력</div>
          <p className="mt-1 line-clamp-2 text-slate-700">{result.input}</p>
        </div>
        <div>
          <div className="font-semibold text-slate-500">응답</div>
          <pre className="mt-1 max-h-44 overflow-auto whitespace-pre-wrap border-l-2 border-slate-200 bg-slate-50 px-3 py-2 text-[12px] leading-5 text-slate-800">
            {result.output || (isRunning ? "응답을 수신 중입니다." : "응답 내용이 없습니다.")}
          </pre>
        </div>
      </div>
    </section>
  );
}
