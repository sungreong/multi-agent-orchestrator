import { CalendarClock, Check, Clock3, Eye, GitPullRequestArrow, UserRound, X, type LucideIcon } from "lucide-react";
import { useEffect, useMemo } from "react";
import { PaginationControls } from "../PaginationControls";
import { AgentReleaseHistory } from "../AgentReleaseHistory";
import { usePagination } from "../../hooks/usePagination";
import { EmptyState, StatusBadge, formatAdminDate, statusTone } from "./AdminUi";
import { AgentVersionDiffViewer } from "./AgentVersionDiffViewer";
import type { AgentVersion, GuardrailReport, PublishRequest, PublishRequestDetail } from "../../types/domain";

type Props = {
  requests: PublishRequest[];
  selectedId: string | null;
  detail?: PublishRequestDetail;
  reviewVersion?: AgentVersion;
  onSelect: (id: string) => void;
  onReview: (action: "approve" | "reject") => void;
};

export function AdminPublishReviewPanel({ requests, selectedId, detail, reviewVersion, onSelect, onReview }: Props) {
  const sortedRequests = useMemo(
    () =>
      [...requests].sort((left, right) => {
        if (left.status === "pending" && right.status !== "pending") return -1;
        if (left.status !== "pending" && right.status === "pending") return 1;
        return new Date(right.created_at).getTime() - new Date(left.created_at).getTime();
      }),
    [requests],
  );
  const requestPagination = usePagination(sortedRequests, {
    initialPageSize: 10,
    resetKey: `${sortedRequests.length}`,
  });
  const pagedRequests = requestPagination.pagedItems;
  const pendingCount = sortedRequests.filter((request) => request.status === "pending").length;
  const selectedRequestExists = Boolean(selectedId && sortedRequests.some((request) => request.id === selectedId));
  const canReview = detail?.request.status === "pending";

  useEffect(() => {
    if (!sortedRequests.length || selectedRequestExists) return;
    onSelect(sortedRequests[0].id);
  }, [onSelect, selectedRequestExists, sortedRequests]);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(24rem,0.82fr)_minmax(0,1.55fr)]">
      <section className="min-w-0 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-semibold">검토 요청 큐</h3>
            <p className="text-xs text-slate-500">요청 상태, 요청자, 생성 시간을 기준으로 검토합니다.</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <StatusBadge tone={pendingCount ? "amber" : "green"}>{pendingCount ? `${pendingCount} 대기` : "대기 없음"}</StatusBadge>
            <span className="text-xs text-slate-500">{requests.length}건</span>
          </div>
        </div>
        <PaginationControls
          itemLabel="검토 요청"
          page={requestPagination.currentPage}
          pageSize={requestPagination.pageSize}
          pageSizeOptions={[10, 20, 50]}
          placement="top"
          variant="compact"
          total={requestPagination.total}
          onPageChange={requestPagination.setPage}
          onPageSizeChange={requestPagination.setPageSize}
        />
        <div className="grid gap-2">
          {pagedRequests.map((request) => (
            <ReviewRequestCard
              key={request.id}
              request={request}
              selected={selectedId === request.id}
              onSelect={() => onSelect(request.id)}
            />
          ))}
        </div>
        <PaginationControls
          itemLabel="검토 요청"
          page={requestPagination.currentPage}
          pageSize={requestPagination.pageSize}
          pageSizeOptions={[10, 20, 50]}
          placement="bottom"
          total={requestPagination.total}
          onPageChange={requestPagination.setPage}
          onPageSizeChange={requestPagination.setPageSize}
        />
        {!requests.length ? <EmptyState title="검토 요청이 없습니다" description="게시 요청이 들어오면 이 큐에 표시됩니다." /> : null}
      </section>

      <section className="min-w-0 overflow-hidden border border-slate-200 bg-white xl:sticky xl:top-4 xl:self-start" style={{ borderRadius: 8 }}>
        {detail ? (
          <div className="grid gap-4">
            <div className="grid gap-3 border-b border-slate-200 bg-slate-50 p-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate text-lg font-semibold">{detail.agent.name}</h3>
                  <StatusBadge tone={statusTone(detail.request.status)}>{statusLabel(detail.request.status)}</StatusBadge>
                </div>
                <p className="mt-1 text-sm text-slate-500">{detail.agent.short_description}</p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-500">
                  <InfoPill icon={GitPullRequestArrow} label={`요청 ${detail.request.id.slice(0, 8)}`} />
                  <InfoPill icon={UserRound} label={detail.request.requested_by} />
                  <InfoPill icon={CalendarClock} label={formatAdminDate(detail.request.created_at)} />
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:min-w-56">
                <button className="button button-primary h-10" disabled={!canReview} onClick={() => onReview("approve")}>
                  <Check size={16} /> 승인
                </button>
                <button className="button h-10" disabled={!canReview} onClick={() => onReview("reject")}>
                  <X size={16} /> 반려
                </button>
                <div className={`sm:col-span-2 border px-3 py-2 text-xs ${canReview ? "border-amber-200 bg-amber-50 text-amber-700" : "border-slate-200 bg-white text-slate-500"}`} style={{ borderRadius: 8 }}>
                  {canReview ? "검토 후 승인 또는 반려를 선택하세요." : `${statusLabel(detail.request.status)} 처리된 요청입니다.`}
                </div>
              </div>
            </div>

            <div className="grid gap-4 px-4 pb-4">
              <div className="grid gap-2 border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-3" style={{ borderRadius: 8 }}>
                <Meta label="Request" value={detail.request.id.slice(0, 12)} />
                <Meta label="Version" value={detail.request.agent_version_id.slice(0, 12)} />
                <Meta label="Reviewed" value={detail.request.reviewed_at ? formatAdminDate(detail.request.reviewed_at) : "대기 중"} />
              </div>

              {reviewVersion ? (
                <>
                  <AgentVersionDiffViewer agent={detail.agent} reviewVersion={reviewVersion} />
                  <ReviewVersion version={reviewVersion} />
                </>
              ) : (
                <EmptyState title="검토 버전을 찾을 수 없습니다" />
              )}

              <AgentReleaseHistory
                agent={detail.agent}
                currentVersionId={detail.agent.current_published_version_id}
                defaultExpanded
              />

              <section className="grid gap-2">
                <h4 className="font-semibold">Guardrail Reports</h4>
                {detail.guardrail_reports.map((report) => <GuardrailCard key={report.id} report={report} />)}
                {!detail.guardrail_reports.length ? <EmptyState title="가드레일 리포트가 없습니다" /> : null}
              </section>
            </div>
          </div>
        ) : (
          <div className="p-4">
            <EmptyState title="검토할 요청을 선택하세요" description="왼쪽 큐에서 요청을 열면 승인/반려와 근거 자료가 함께 표시됩니다." />
          </div>
        )}
      </section>
    </div>
  );
}

function ReviewRequestCard({
  request,
  selected,
  onSelect,
}: {
  request: PublishRequest;
  selected: boolean;
  onSelect: () => void;
}) {
  const isPending = request.status === "pending";
  return (
    <button
      className={`grid gap-3 border bg-white p-3 text-left text-sm transition-colors hover:border-slate-400 hover:bg-slate-50 ${
        selected ? "border-slate-950 ring-1 ring-slate-950" : isPending ? "border-amber-200" : "border-slate-200"
      }`}
      style={{ borderRadius: 8 }}
      onClick={onSelect}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={statusTone(request.status)}>{statusLabel(request.status)}</StatusBadge>
            {isPending ? <span className="text-xs font-semibold text-amber-700">승인 필요</span> : null}
          </span>
          <span className="mt-2 block font-semibold text-slate-950">{request.id.slice(0, 8)}</span>
          <span className="mt-1 block truncate text-xs text-slate-500">agent {request.agent_id.slice(0, 8)}</span>
        </span>
        <span className="inline-flex h-8 shrink-0 items-center gap-1 border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700" style={{ borderRadius: 6 }}>
          <Eye size={13} /> 검토
        </span>
      </span>
      <span className="grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <UserRound size={13} className="shrink-0" />
          <span className="truncate">{request.requested_by}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 sm:justify-end">
          <Clock3 size={13} className="shrink-0" />
          <span className="truncate">{formatAdminDate(request.created_at)}</span>
        </span>
      </span>
    </button>
  );
}

function InfoPill({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 border border-slate-200 bg-white px-2 py-1" style={{ borderRadius: 999 }}>
      <Icon size={13} className="shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

function statusLabel(status: string) {
  if (status === "pending") return "대기";
  if (status === "approved") return "승인됨";
  if (status === "rejected") return "반려됨";
  return status;
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="label">{label}</div>
      <div className="truncate text-slate-700">{value}</div>
    </div>
  );
}

function ReviewVersion({ version }: { version: AgentVersion }) {
  return (
    <section className="grid gap-3">
      <div className="border border-slate-200 p-3" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">검토 대상 Prompt</h4>
          <span className="text-xs text-slate-500">v{version.version_number} · {version.model_name}</span>
        </div>
        <div className="mt-1 truncate text-xs text-slate-500">{version.system_prompt_path || "legacy-db-text"}</div>
        <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap border border-slate-100 bg-slate-50 p-3 text-xs text-slate-700" style={{ borderRadius: 6 }}>
          {version.system_prompt}
        </pre>
      </div>
      <div className="border border-slate-200 p-3" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">대표 예시 질문</h4>
          <span className="text-xs text-slate-500">{version.example_questions.length}/3</span>
        </div>
        <div className="mt-2 grid gap-1.5">
          {version.example_questions.map((question, index) => (
            <div key={`${question}-${index}`} className="border border-slate-100 bg-slate-50 px-2 py-1.5 text-sm text-slate-700" style={{ borderRadius: 6 }}>
              {index + 1}. {question}
            </div>
          ))}
          {!version.example_questions.length ? <div className="text-sm text-amber-700">등록된 대표 질문이 없습니다.</div> : null}
        </div>
      </div>
      {version.prompt_assets.map((asset) => (
        <div key={asset.id} className="border border-slate-200 p-3" style={{ borderRadius: 8 }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">{asset.file_name}</h4>
            <StatusBadge tone="sky">{asset.usage_mode}</StatusBadge>
          </div>
          <div className="mt-1 truncate text-xs text-slate-500">{asset.content_path || "legacy-db-text"}</div>
          <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap border border-slate-100 bg-slate-50 p-3 text-xs text-slate-700" style={{ borderRadius: 6 }}>
            {asset.content_text}
          </pre>
        </div>
      ))}
    </section>
  );
}

function GuardrailCard({ report }: { report: GuardrailReport }) {
  return (
    <div className="border border-slate-200 p-3" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold">Risk {report.risk_level}</div>
        <StatusBadge tone={report.is_blocking ? "rose" : "green"}>{report.is_blocking ? "blocking" : "pass"}</StatusBadge>
      </div>
      <pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap border border-slate-100 bg-slate-50 p-3 text-xs text-slate-700" style={{ borderRadius: 6 }}>
        {JSON.stringify(report.checks_json, null, 2)}
      </pre>
    </div>
  );
}
