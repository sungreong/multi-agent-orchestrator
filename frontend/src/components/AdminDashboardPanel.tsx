import {
  Activity,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Database,
  Filter,
  FileClock,
  Gauge,
  LayoutDashboard,
  ListChecks,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { getAdminDashboard, listAdminAuditLogs } from "../api/endpoints";
import { StatusBadge, statusTone } from "./admin/AdminUi";
import { PaginationControls } from "./PaginationControls";
import { usePagination } from "../hooks/usePagination";
import type { AdminRun, AdminRunAgent, Agent, AgentDbRow, AgentUsage, AgentUsageBucket, AuditLog } from "../types/domain";

type Props = {
  agents: Agent[];
  debugRows?: AgentDbRow[];
  showDebugRows?: boolean;
  onLoadDebugRows?: () => void;
  onOpenPublishReview?: () => void;
};

type OperationView = "overview" | "runs" | "issues" | "governance";

const operationViews = [
  {
    id: "overview",
    label: "운영 현황",
    description: "KPI와 주의 필요 항목",
    icon: LayoutDashboard,
  },
  {
    id: "runs",
    label: "실행 모니터링",
    description: "최근 실행과 호출량",
    icon: ListChecks,
  },
  {
    id: "issues",
    label: "장애/실패 분석",
    description: "실패 구간과 반복 패턴",
    icon: ShieldAlert,
  },
  {
    id: "governance",
    label: "검토·감사",
    description: "승인 병목과 변경 추적",
    icon: FileClock,
  },
] as const;

const statusOptions = ["", "created", "running", "completed", "failed", "blocked"];
const entityOptions = ["", "user", "agent", "agent_run", "tool", "publish_request", "prompt_asset"];

const statusLabel: Record<string, string> = {
  created: "생성",
  running: "실행 중",
  completed: "완료",
  failed: "실패",
  blocked: "차단",
};

const entityLabel: Record<string, string> = {
  user: "사용자",
  agent: "에이전트",
  agent_run: "실행",
  tool: "Tool",
  publish_request: "배포 요청",
  prompt_asset: "프롬프트 자산",
};

function formatDate(value?: string | null) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatMs(value: number) {
  if (!value) return "-";
  if (value < 1000) return `${value}ms`;
  return `${(value / 1000).toFixed(1)}s`;
}

function displayAgentName(name: string) {
  if (/^Smoke Tool Agent/i.test(name)) return "Tool 점검 에이전트";
  if (/^Smoke Risk Agent/i.test(name)) return "리스크 점검 에이전트";
  if (/^Smoke Product Agent/i.test(name)) return "제품 점검 에이전트";
  if (/^Smoke Official Agent/i.test(name)) return "공식 점검 에이전트";
  if (/^Smoke\b/i.test(name)) return name.replace(/^Smoke\s+/i, "운영 점검 ");
  return name;
}

function displayModelName(name?: string) {
  if (!name) return "";
  if (/fake/i.test(name)) return "기본 모델";
  return name;
}

function snapshotText(agent: AdminRunAgent) {
  const snapshot = agent.snapshot_json as {
    agent_name?: string;
    agent_version_number?: number;
    model_name?: string;
    tools?: Array<{ tool_name?: string; tool_version_number?: number }>;
  };
  const name = displayAgentName(snapshot.agent_name ?? agent.agent_name);
  const version = snapshot.agent_version_number ? `v${snapshot.agent_version_number}` : "v?";
  const modelName = displayModelName(snapshot.model_name);
  const model = modelName ? ` · ${modelName}` : "";
  return `${name} ${version}${model}`;
}

function snapshotTools(agent: AdminRunAgent) {
  const snapshot = agent.snapshot_json as {
    tools?: Array<{ tool_name?: string; tool_version_number?: number }>;
  };
  return snapshot.tools ?? [];
}

function auditSummary(log: AuditLog) {
  const fields = log.metadata_json.changed_fields;
  if (Array.isArray(fields) && fields.length) {
    return `changed: ${fields.join(", ")}`;
  }
  const after = log.metadata_json.after as { status?: string; name?: string } | undefined;
  if (after?.status || after?.name) {
    return [after.name, after.status].filter(Boolean).join(" · ");
  }
  return "";
}

export function AdminDashboardPanel({
  agents,
  debugRows = [],
  showDebugRows = false,
  onLoadDebugRows,
  onOpenPublishReview,
}: Props) {
  const [activeView, setActiveView] = useState<OperationView>("overview");
  const [sinceDays, setSinceDays] = useState(7);
  const [bucket, setBucket] = useState<"day" | "hour">("day");
  const [status, setStatus] = useState("");
  const [agentId, setAgentId] = useState("");
  const [auditAction, setAuditAction] = useState("");
  const [auditEntity, setAuditEntity] = useState("");

  const dashboardQuery = useQuery({
    queryKey: ["admin-dashboard", sinceDays, bucket, status, agentId],
    queryFn: () =>
      getAdminDashboard({
        since_days: sinceDays,
        bucket,
        status,
        agent_id: agentId,
      }),
  });

  const auditQuery = useQuery({
    queryKey: ["admin-audit-logs", sinceDays, auditAction, auditEntity],
    queryFn: () =>
      listAdminAuditLogs({
        since_days: sinceDays,
        action: auditAction,
        entity_type: auditEntity,
        limit: 60,
      }),
  });

  const dashboard = dashboardQuery.data;
  const logs = auditQuery.data ?? dashboard?.audit_logs ?? [];
  const summary = dashboard?.summary;
  const totalRuns = summary?.total_runs ?? 0;
  const completedRuns = summary?.completed_runs ?? 0;
  const failedRuns = summary?.failed_runs ?? 0;
  const blockedRuns = summary?.blocked_runs ?? 0;
  const issueRuns = failedRuns + blockedRuns;
  const completionRate = totalRuns ? Math.round((completedRuns / totalRuns) * 100) : 0;
  const issueRate = totalRuns ? Math.round((issueRuns / totalRuns) * 100) : 0;
  const buckets = dashboard?.buckets ?? [];
  const maxBucketRuns = Math.max(1, ...buckets.map((item) => item.run_count));
  const issueBuckets = buckets.filter((item) => item.failed_count + item.blocked_count > 0).slice(0, 10);
  const agentUsage = dashboard?.agent_usage ?? [];
  const avgLatency = useMemo(() => {
    const weightedTotal = agentUsage.reduce((sum, item) => sum + item.avg_latency_ms * item.total_runs, 0);
    const runTotal = agentUsage.reduce((sum, item) => sum + item.total_runs, 0);
    return runTotal ? Math.round(weightedTotal / runTotal) : 0;
  }, [agentUsage]);

  const activeFilterCount = [status, agentId].filter(Boolean).length;
  const selectedAgentName = agents.find((agent) => agent.id === agentId)?.name ?? "전체 에이전트";

  function refresh() {
    void dashboardQuery.refetch();
    void auditQuery.refetch();
  }

  return (
    <div className="grid gap-4">
      <section className="panel p-4">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-start">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-semibold text-slate-950">운영 콘솔</h3>
              {dashboardQuery.isFetching || auditQuery.isFetching ? (
                <span className="inline-flex h-6 items-center border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-500" style={{ borderRadius: 999 }}>
                  동기화 중
                </span>
              ) : null}
            </div>
            <p className="mt-1 max-w-3xl text-sm text-slate-500">
              운영은 관측과 진단 중심으로 나누고, 실제 변경 작업은 사용자·Tools·공식 Agent·배포 검토 탭에서 처리합니다.
            </p>
          </div>
          <button className="button" onClick={refresh}>
            <RefreshCw size={16} /> 새로고침
          </button>
        </div>

        <div className="mt-4 grid gap-2 md:grid-cols-2 xl:grid-cols-4" role="tablist" aria-label="운영 세부 화면">
          {operationViews.map((view) => {
            const Icon = view.icon;
            const isActive = activeView === view.id;
            return (
              <button
                key={view.id}
                role="tab"
                aria-selected={isActive}
                className={`grid min-h-20 gap-2 border p-3 text-left transition-colors ${
                  isActive
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                }`}
                style={{ borderRadius: 8 }}
                onClick={() => setActiveView(view.id)}
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <Icon size={16} /> {view.label}
                </span>
                <span className={`text-xs ${isActive ? "text-slate-200" : "text-slate-500"}`}>{view.description}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <Filter size={15} /> 조회 조건
          </div>
          <div className="text-xs text-slate-500">
            {selectedAgentName} · {sinceDays}일 범위{activeFilterCount ? ` · 필터 ${activeFilterCount}개` : ""}
          </div>
        </div>
        <div className="grid gap-2 md:grid-cols-4">
          <label>
            <span className="label">기간</span>
            <select className="input mt-1" value={sinceDays} onChange={(event) => setSinceDays(Number(event.target.value))}>
              <option value={1}>최근 1일</option>
              <option value={7}>최근 7일</option>
              <option value={30}>최근 30일</option>
              <option value={90}>최근 90일</option>
            </select>
          </label>
          <label>
            <span className="label">집계</span>
            <select className="input mt-1" value={bucket} onChange={(event) => setBucket(event.target.value as "day" | "hour")}>
              <option value="day">일별</option>
              <option value="hour">시간별</option>
            </select>
          </label>
          <label>
            <span className="label">상태</span>
            <select className="input mt-1" value={status} onChange={(event) => setStatus(event.target.value)}>
              {statusOptions.map((item) => (
                <option key={item || "all"} value={item}>
                  {item ? statusLabel[item] ?? item : "전체"}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="label">에이전트</span>
            <select className="input mt-1" value={agentId} onChange={(event) => setAgentId(event.target.value)}>
              <option value="">전체</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {activeView === "overview" ? (
        <OverviewSection
          sinceDays={sinceDays}
          bucket={bucket}
          totalRuns={totalRuns}
          completionRate={completionRate}
          completedRuns={completedRuns}
          issueRuns={issueRuns}
          issueRate={issueRate}
          runningRuns={summary?.running_runs ?? 0}
          pendingReviews={summary?.pending_publish_requests ?? 0}
          avgLatency={avgLatency}
          activeUsers={summary?.active_users ?? 0}
          buckets={buckets}
          maxBucketRuns={maxBucketRuns}
          issueBuckets={issueBuckets}
          onOpenPublishReview={onOpenPublishReview}
        />
      ) : null}

      {activeView === "runs" ? (
        <RunMonitoringSection
          agentUsage={agentUsage}
          recentRuns={dashboard?.recent_runs ?? []}
          bucket={bucket}
          buckets={buckets}
          maxBucketRuns={maxBucketRuns}
        />
      ) : null}

      {activeView === "issues" ? (
        <IssueAnalysisSection
          agentUsage={agentUsage}
          issueBuckets={issueBuckets}
          failedRuns={failedRuns}
          blockedRuns={blockedRuns}
          issueRate={issueRate}
        />
      ) : null}

      {activeView === "governance" ? (
        <GovernanceSection
          auditAction={auditAction}
          auditEntity={auditEntity}
          auditEvents={summary?.audit_events ?? logs.length}
          debugRows={debugRows}
          logs={logs}
          pendingReviews={summary?.pending_publish_requests ?? 0}
          showDebugRows={showDebugRows}
          onAuditActionChange={setAuditAction}
          onAuditEntityChange={setAuditEntity}
          onLoadDebugRows={onLoadDebugRows}
          onOpenPublishReview={onOpenPublishReview}
        />
      ) : null}
    </div>
  );
}

function OverviewSection({
  sinceDays,
  bucket,
  totalRuns,
  completionRate,
  completedRuns,
  issueRuns,
  issueRate,
  runningRuns,
  pendingReviews,
  avgLatency,
  activeUsers,
  buckets,
  maxBucketRuns,
  issueBuckets,
  onOpenPublishReview,
}: {
  sinceDays: number;
  bucket: "day" | "hour";
  totalRuns: number;
  completionRate: number;
  completedRuns: number;
  issueRuns: number;
  issueRate: number;
  runningRuns: number;
  pendingReviews: number;
  avgLatency: number;
  activeUsers: number;
  buckets: AgentUsageBucket[];
  maxBucketRuns: number;
  issueBuckets: AgentUsageBucket[];
  onOpenPublishReview?: () => void;
}) {
  const mainIssue = issueBuckets[0];

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric icon={<Activity size={16} />} label="전체 실행" value={totalRuns} detail={`${sinceDays}일 범위`} />
        <Metric icon={<ShieldCheck size={16} />} label="완료율" value={`${completionRate}%`} detail={`${completedRuns} 완료`} tone="green" />
        <Metric icon={<TriangleAlert size={16} />} label="실패/차단" value={issueRuns} detail={`전체의 ${issueRate}%`} tone={issueRuns ? "rose" : "green"} />
        <Metric icon={<Clock3 size={16} />} label="평균 지연" value={formatMs(avgLatency)} detail={`${runningRuns} 실행 중`} />
        <Metric icon={<ClipboardCheck size={16} />} label="검토 대기" value={pendingReviews} detail={`${activeUsers} 활성 사용자`} tone={pendingReviews ? "amber" : "slate"} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(20rem,0.6fr)]">
        <section className="panel p-4">
          <SectionHeader
            title="호출 추이"
            description="최근 구간별 실행량과 실패량을 한 줄에서 비교합니다."
            meta={`${bucket === "hour" ? "시간" : "일"} 단위`}
          />
          <TrendRows buckets={buckets.slice(0, 10)} maxBucketRuns={maxBucketRuns} />
        </section>

        <section className="panel p-4">
          <SectionHeader title="주의 필요" description="처리 우선순위가 높은 운영 신호입니다." />
          <div className="mt-4 grid gap-3">
            {pendingReviews ? (
              <AttentionRow
                icon={<ClipboardCheck size={16} />}
                title={`배포 검토 ${pendingReviews}건 대기`}
                detail="검토/승인 현황에서 병목을 확인하고 배포 검토 탭에서 처리하세요."
                actionLabel="검토 열기"
                onAction={onOpenPublishReview}
              />
            ) : null}
            {mainIssue ? (
              <AttentionRow
                icon={<TriangleAlert size={16} />}
                title={`${displayAgentName(mainIssue.agent_name)} 이슈 ${mainIssue.failed_count + mainIssue.blocked_count}건`}
                detail={`${formatDate(mainIssue.bucket_start)} 구간에 실패 또는 차단이 집중되었습니다.`}
              />
            ) : null}
            {!pendingReviews && !mainIssue ? (
              <EmptyBlock title="즉시 조치할 항목이 없습니다" description="실행 상태와 검토 대기 상태가 안정적입니다." />
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

function RunMonitoringSection({
  agentUsage,
  recentRuns,
  bucket,
  buckets,
  maxBucketRuns,
}: {
  agentUsage: AgentUsage[];
  recentRuns: AdminRun[];
  bucket: "day" | "hour";
  buckets: AgentUsageBucket[];
  maxBucketRuns: number;
}) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(22rem,0.9fr)]">
        <section className="panel p-4">
          <SectionHeader title="최근 실행" description="입력 요약, 상태, 사용 에이전트, 지연 시간을 함께 확인합니다." meta={`${recentRuns.length}건`} />
          <RunList runs={recentRuns} />
        </section>

        <section className="panel p-4">
          <SectionHeader title="에이전트별 호출량" description="운영 품질을 에이전트 단위로 비교합니다." meta="평균 지연 포함" />
          <UsageTable items={agentUsage} />
        </section>
      </div>

      <section className="panel p-4">
        <SectionHeader title="실행량 흐름" description="모니터링 화면에서는 상세 실행 목록과 같은 기준으로 추이를 봅니다." meta={`${bucket === "hour" ? "시간" : "일"} 단위`} />
        <TrendRows buckets={buckets.slice(0, 12)} maxBucketRuns={maxBucketRuns} />
      </section>
    </div>
  );
}

function IssueAnalysisSection({
  agentUsage,
  issueBuckets,
  failedRuns,
  blockedRuns,
  issueRate,
}: {
  agentUsage: AgentUsage[];
  issueBuckets: AgentUsageBucket[];
  failedRuns: number;
  blockedRuns: number;
  issueRate: number;
}) {
  const issueAgents = agentUsage
    .filter((item) => item.failed_runs + item.blocked_runs > 0)
    .sort((left, right) => right.failed_runs + right.blocked_runs - (left.failed_runs + left.blocked_runs));
  const issueAgentPagination = usePagination(issueAgents, {
    initialPageSize: 10,
    resetKey: `${agentUsage.length}|${failedRuns}|${blockedRuns}`,
  });
  const pagedIssueAgents = issueAgentPagination.pagedItems;

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Metric icon={<Gauge size={16} />} label="이슈율" value={`${issueRate}%`} detail="실패와 차단 합산" tone={issueRate ? "rose" : "green"} />
        <Metric icon={<TriangleAlert size={16} />} label="실패" value={failedRuns} detail="실패 실행" tone={failedRuns ? "rose" : "green"} />
        <Metric icon={<ShieldAlert size={16} />} label="차단" value={blockedRuns} detail="차단 실행" tone={blockedRuns ? "rose" : "green"} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <section className="panel p-4">
          <SectionHeader title="이슈 구간" description="실패 또는 차단이 발생한 시간대만 모았습니다." meta="최대 10개" />
          <div className="mt-3 grid gap-1">
            {issueBuckets.map((item) => (
              <div key={`${item.bucket_start}-${item.agent_id}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-t border-slate-100 py-3 text-sm">
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-900">{displayAgentName(item.agent_name)}</div>
                  <div className="text-xs text-slate-500">{formatDate(item.bucket_start)}</div>
                </div>
                <div className="text-right tabular-nums">
                  <div className="font-semibold text-rose-600">{item.failed_count + item.blocked_count}</div>
                  <div className="text-xs text-slate-500">{item.run_count} 전체</div>
                </div>
              </div>
            ))}
            {!issueBuckets.length ? <EmptyBlock title="이슈 구간이 없습니다" description="선택한 기간과 필터에서 실패 또는 차단이 발생하지 않았습니다." /> : null}
          </div>
        </section>

        <section className="panel p-4">
          <SectionHeader title="반복 실패 에이전트" description="실패/차단 수가 많은 에이전트부터 확인합니다." />
          <div className="mt-3">
            <PaginationControls
              itemLabel="에이전트"
              page={issueAgentPagination.currentPage}
              pageSize={issueAgentPagination.pageSize}
              pageSizeOptions={[10, 20, 50]}
              placement="top"
              variant="compact"
              total={issueAgentPagination.total}
              onPageChange={issueAgentPagination.setPage}
              onPageSizeChange={issueAgentPagination.setPageSize}
            />
          </div>
          <div className="mt-3 overflow-auto">
            <table className="w-full min-w-[540px] text-left text-sm">
              <thead className="text-xs font-semibold text-slate-500">
                <tr>
                  <th className="py-2">에이전트</th>
                  <th className="px-2 text-right">전체</th>
                  <th className="px-2 text-right">실패</th>
                  <th className="px-2 text-right">차단</th>
                  <th className="px-2 text-right">이슈율</th>
                </tr>
              </thead>
              <tbody>
                {pagedIssueAgents.map((item) => {
                  const issues = item.failed_runs + item.blocked_runs;
                  const rate = item.total_runs ? Math.round((issues / item.total_runs) * 100) : 0;
                  return (
                    <tr key={item.agent_id} className="border-t border-slate-100">
                      <td className="max-w-64 truncate py-2 pr-2 font-medium text-slate-900">{displayAgentName(item.agent_name)}</td>
                      <td className="px-2 text-right tabular-nums">{item.total_runs}</td>
                      <td className="px-2 text-right tabular-nums text-rose-600">{item.failed_runs}</td>
                      <td className="px-2 text-right tabular-nums text-rose-600">{item.blocked_runs}</td>
                      <td className="px-2 text-right tabular-nums">{rate}%</td>
                    </tr>
                  );
                })}
                {!issueAgents.length ? (
                  <tr>
                    <td className="py-3 text-slate-500" colSpan={5}>반복 실패 데이터가 없습니다.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <PaginationControls
            itemLabel="에이전트"
            page={issueAgentPagination.currentPage}
            pageSize={issueAgentPagination.pageSize}
            pageSizeOptions={[10, 20, 50]}
            placement="bottom"
            total={issueAgentPagination.total}
            onPageChange={issueAgentPagination.setPage}
            onPageSizeChange={issueAgentPagination.setPageSize}
          />
        </section>
      </div>
    </div>
  );
}

function GovernanceSection({
  auditAction,
  auditEntity,
  auditEvents,
  debugRows,
  logs,
  pendingReviews,
  showDebugRows,
  onAuditActionChange,
  onAuditEntityChange,
  onLoadDebugRows,
  onOpenPublishReview,
}: {
  auditAction: string;
  auditEntity: string;
  auditEvents: number;
  debugRows: AgentDbRow[];
  logs: AuditLog[];
  pendingReviews: number;
  showDebugRows: boolean;
  onAuditActionChange: (value: string) => void;
  onAuditEntityChange: (value: string) => void;
  onLoadDebugRows?: () => void;
  onOpenPublishReview?: () => void;
}) {
  const auditPagination = usePagination(logs, {
    initialPageSize: 12,
    resetKey: `${auditAction}|${auditEntity}|${logs.length}`,
  });
  const pagedLogs = auditPagination.pagedItems;

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Metric icon={<ClipboardCheck size={16} />} label="검토 대기" value={pendingReviews} detail="배포 요청" tone={pendingReviews ? "amber" : "green"} />
        <Metric icon={<FileClock size={16} />} label="감사 이벤트" value={auditEvents} detail="선택 기간" />
        <Metric icon={<Database size={16} />} label="진단 데이터" value={showDebugRows ? debugRows.length : "-"} detail="Agent DB 행" />
      </div>

      <section className="panel p-4">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-start">
          <SectionHeader title="검토/승인 현황" description="운영 화면에서는 병목만 보고, 실제 승인/반려는 배포 검토 탭에서 처리합니다." />
          <button className="button button-primary" onClick={onOpenPublishReview} disabled={!onOpenPublishReview}>
            배포 검토 열기 <ArrowRight size={16} />
          </button>
        </div>
      </section>

      <section className="panel p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_180px] md:items-end">
          <SectionHeader title="감사 로그" description="관리자 변경 행위만 분리해 추적합니다. 실행 로그는 실행 모니터링에서 확인합니다." />
          <label>
            <span className="label">액션</span>
            <div className="search-field mt-1">
              <Search className="search-field-icon" size={15} />
              <input
                className="input search-field-input-sm"
                placeholder="액션 필터"
                value={auditAction}
                onChange={(event) => onAuditActionChange(event.target.value)}
              />
            </div>
          </label>
          <label>
            <span className="label">엔티티</span>
            <select className="input mt-1" value={auditEntity} onChange={(event) => onAuditEntityChange(event.target.value)}>
              {entityOptions.map((item) => (
                <option key={item || "all"} value={item}>
                  {item ? entityLabel[item] ?? item : "전체 엔티티"}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3">
          <PaginationControls
            itemLabel="감사 로그"
            page={auditPagination.currentPage}
            pageSize={auditPagination.pageSize}
            pageSizeOptions={[12, 24, 50]}
            placement="top"
            variant="compact"
            total={auditPagination.total}
            onPageChange={auditPagination.setPage}
            onPageSizeChange={auditPagination.setPageSize}
          />
        </div>

        <div className="mt-4 max-h-96 overflow-auto">
          {pagedLogs.map((log) => (
            <div key={log.id} className="grid gap-1 border-t border-slate-100 py-3 text-sm md:grid-cols-[9rem_11rem_minmax(0,1fr)]">
              <span className="text-xs text-slate-500">{formatDate(log.created_at)}</span>
              <span className="font-medium text-slate-900">{log.action}</span>
              <div className="min-w-0">
                <div className="truncate text-slate-600">
                  {log.entity_type}:{log.entity_id.slice(0, 8)} · {log.request_id.slice(0, 12)}
                </div>
                {auditSummary(log) ? <div className="truncate text-xs text-slate-500">{auditSummary(log)}</div> : null}
              </div>
            </div>
          ))}
          {!logs.length ? <EmptyBlock title="감사 로그가 없습니다" description="선택한 조건에 해당하는 변경 이력이 없습니다." /> : null}
        </div>
        <PaginationControls
          itemLabel="감사 로그"
          page={auditPagination.currentPage}
          pageSize={auditPagination.pageSize}
          pageSizeOptions={[12, 24, 50]}
          placement="bottom"
          total={auditPagination.total}
          onPageChange={auditPagination.setPage}
          onPageSizeChange={auditPagination.setPageSize}
        />

        <details className="mt-4 border-t border-slate-100 pt-4">
          <summary className="cursor-pointer text-sm font-semibold text-slate-900">진단 데이터</summary>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-500">운영 데이터와 DB 행을 비교해야 할 때만 펼쳐 확인합니다.</p>
            <button className="button" onClick={onLoadDebugRows} disabled={!onLoadDebugRows}>
              <Database size={16} /> Agent DB 조회
            </button>
          </div>
          {showDebugRows ? (
            <pre className="mt-3 max-h-[70vh] overflow-auto border border-slate-200 bg-slate-50 p-3 text-xs whitespace-pre-wrap" style={{ borderRadius: 6 }}>
              {JSON.stringify(debugRows, null, 2)}
            </pre>
          ) : null}
        </details>
      </section>
    </div>
  );
}

function TrendRows({ buckets, maxBucketRuns }: { buckets: AgentUsageBucket[]; maxBucketRuns: number }) {
  return (
    <div className="mt-4 grid gap-2">
      {buckets.map((item) => {
        const issueCount = item.failed_count + item.blocked_count;
        return (
          <div key={`${item.bucket_start}-${item.agent_id}`} className="grid gap-2 text-sm md:grid-cols-[12rem_minmax(0,1fr)_4.5rem] md:items-center">
            <div className="min-w-0">
              <div className="truncate font-medium text-slate-800">{displayAgentName(item.agent_name)}</div>
              <div className="text-xs text-slate-500">{formatDate(item.bucket_start)}</div>
            </div>
            <div className="h-3 overflow-hidden bg-slate-100" style={{ borderRadius: 999 }}>
              <div
                className={issueCount ? "h-full bg-rose-400" : "h-full bg-slate-900"}
                style={{ width: `${Math.max(4, (item.run_count / maxBucketRuns) * 100)}%` }}
              />
            </div>
            <div className="text-right text-xs tabular-nums text-slate-600">
              <span className="font-semibold text-slate-900">{item.run_count}</span>
              {issueCount ? <span className="ml-1 text-rose-600">/{issueCount}</span> : null}
            </div>
          </div>
        );
      })}
      {!buckets.length ? <EmptyBlock title="호출 추이 데이터가 없습니다" description="선택한 기간에 실행 기록이 없습니다." /> : null}
    </div>
  );
}

function RunList({ runs }: { runs: AdminRun[] }) {
  const runPagination = usePagination(runs, {
    initialPageSize: 5,
    resetKey: `${runs.length}`,
  });
  const pagedRuns = runPagination.pagedItems;

  return (
    <div className="mt-3 grid gap-2">
      <PaginationControls
        itemLabel="실행"
        page={runPagination.currentPage}
        pageSize={runPagination.pageSize}
        pageSizeOptions={[5, 10, 20]}
        placement="top"
        variant="compact"
        total={runPagination.total}
        onPageChange={runPagination.setPage}
        onPageSizeChange={runPagination.setPageSize}
      />
      {pagedRuns.map((run) => (
        <div key={run.id} className="grid gap-2 border-t border-slate-100 py-3 text-sm lg:grid-cols-[7rem_minmax(0,1fr)_8rem] lg:items-start">
          <StatusBadge tone={statusTone(run.status)}>{statusLabel[run.status] ?? run.status}</StatusBadge>
          <div className="min-w-0">
            <div className="truncate text-slate-800">{run.input_preview}</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {run.agents.map((agent) => (
                <span
                  key={`${run.id}-${agent.agent_version_id}`}
                  className="border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600"
                  style={{ borderRadius: 6 }}
                  title={`${agent.status} · execution #${agent.execution_order + 1}`}
                >
                  {snapshotText(agent)}
                </span>
              ))}
            </div>
            {run.agents.some((agent) => snapshotTools(agent).length > 0) ? (
              <div className="mt-1 flex flex-wrap gap-1 text-xs text-slate-500">
                {run.agents.flatMap((agent) =>
                  snapshotTools(agent).map((tool, index) => (
                    <span key={`${agent.agent_version_id}-${tool.tool_name ?? "tool"}-${index}`}>
                      {tool.tool_name ?? "tool"} v{tool.tool_version_number ?? "?"}
                    </span>
                  )),
                )}
              </div>
            ) : null}
          </div>
          <span className="text-right text-xs tabular-nums text-slate-500">
            {formatDate(run.created_at)}
            <br />
            {formatMs(run.latency_ms)}
          </span>
        </div>
      ))}
      {!runs.length ? <EmptyBlock title="최근 실행이 없습니다" description="선택한 필터에 해당하는 실행 기록이 없습니다." /> : null}
      <PaginationControls
        itemLabel="실행"
        page={runPagination.currentPage}
        pageSize={runPagination.pageSize}
        pageSizeOptions={[5, 10, 20]}
        placement="bottom"
        total={runPagination.total}
        onPageChange={runPagination.setPage}
        onPageSizeChange={runPagination.setPageSize}
      />
    </div>
  );
}

function UsageTable({ items }: { items: AgentUsage[] }) {
  const usagePagination = usePagination(items, {
    initialPageSize: 10,
    resetKey: `${items.length}`,
  });
  const pagedItems = usagePagination.pagedItems;

  return (
    <div className="mt-3 grid gap-2">
      <PaginationControls
        itemLabel="에이전트"
        page={usagePagination.currentPage}
        pageSize={usagePagination.pageSize}
        pageSizeOptions={[10, 20, 50]}
        placement="top"
        variant="compact"
        total={usagePagination.total}
        onPageChange={usagePagination.setPage}
        onPageSizeChange={usagePagination.setPageSize}
      />
      <div className="overflow-auto">
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="text-xs font-semibold text-slate-500">
            <tr>
              <th className="py-2">에이전트</th>
              <th className="px-2 text-right">실행</th>
              <th className="px-2 text-right">완료</th>
              <th className="px-2 text-right">실패</th>
              <th className="px-2 text-right">지연</th>
              <th className="px-2 text-right">마지막 실행</th>
            </tr>
          </thead>
          <tbody>
            {pagedItems.map((item) => (
              <tr key={item.agent_id} className="border-t border-slate-100">
                <td className="max-w-64 truncate py-2 pr-2 font-medium text-slate-900">{displayAgentName(item.agent_name)}</td>
                <td className="px-2 text-right tabular-nums">{item.total_runs}</td>
                <td className="px-2 text-right tabular-nums">{item.completed_runs}</td>
                <td className="px-2 text-right tabular-nums">{item.failed_runs + item.blocked_runs}</td>
                <td className="px-2 text-right tabular-nums">{formatMs(item.avg_latency_ms)}</td>
                <td className="px-2 text-right tabular-nums">{formatDate(item.last_run_at)}</td>
              </tr>
            ))}
            {!items.length ? (
              <tr>
                <td className="py-3 text-slate-500" colSpan={6}>호출 데이터가 없습니다.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <PaginationControls
        itemLabel="에이전트"
        page={usagePagination.currentPage}
        pageSize={usagePagination.pageSize}
        pageSizeOptions={[10, 20, 50]}
        placement="bottom"
        total={usagePagination.total}
        onPageChange={usagePagination.setPage}
        onPageSizeChange={usagePagination.setPageSize}
      />
    </div>
  );
}

function SectionHeader({ title, description, meta }: { title: string; description?: string; meta?: string }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h4 className="font-semibold text-slate-950">{title}</h4>
        {description ? <p className="mt-1 text-sm text-slate-500">{description}</p> : null}
      </div>
      {meta ? <span className="text-xs text-slate-500">{meta}</span> : null}
    </div>
  );
}

function AttentionRow({
  icon,
  title,
  detail,
  actionLabel,
  onAction,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="grid gap-3 border-t border-slate-100 py-3 text-sm sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
      <div className="flex h-9 w-9 items-center justify-center border border-amber-200 bg-amber-50 text-amber-700" style={{ borderRadius: 8 }}>
        {icon}
      </div>
      <div className="min-w-0">
        <div className="font-semibold text-slate-900">{title}</div>
        <div className="mt-1 text-xs text-slate-500">{detail}</div>
      </div>
      {actionLabel ? (
        <button className="button h-9" onClick={onAction} disabled={!onAction}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

function EmptyBlock({ title, description }: { title: string; description?: string }) {
  return (
    <div className="border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600" style={{ borderRadius: 8 }}>
      <div className="font-semibold text-slate-800">{title}</div>
      {description ? <div className="mt-1 text-xs text-slate-500">{description}</div> : null}
    </div>
  );
}

function Metric({
  icon,
  label,
  value,
  detail,
  tone = "slate",
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  detail?: string;
  tone?: "green" | "rose" | "amber" | "slate";
}) {
  const toneClass =
    tone === "rose"
      ? "text-rose-600"
      : tone === "green"
        ? "text-emerald-700"
        : tone === "amber"
          ? "text-amber-700"
          : "text-slate-950";
  return (
    <div className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
        {icon} {label}
      </div>
      <div className={`mt-2 text-2xl font-semibold tabular-nums ${toneClass}`}>{value}</div>
      {detail ? <div className="mt-1 truncate text-xs text-slate-500">{detail}</div> : null}
    </div>
  );
}
