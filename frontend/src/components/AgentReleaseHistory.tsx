import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  Copy,
  FileDiff,
  FileText,
  GitCommitHorizontal,
  History,
  Minus,
  Plus,
  RotateCcw,
  Rows3,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Agent, AgentVersion } from "../types/domain";
import { formatVersionStatus } from "../pages/agentBuilderUtils";
import {
  buildAgentVersionDiff,
  resolvePreviousPublishVersion,
  type AgentVersionDiff,
  type DiffFileStatus,
  type DiffLine,
  type VersionDiffFile,
} from "./admin/agentVersionDiff";

type Props = {
  agent: Agent;
  currentVersionId?: string | null;
  draftVersionId?: string | null;
  onOpenDraft?: () => void;
  defaultExpanded?: boolean;
};

const releaseStatuses = new Set(["published", "pending_review", "disabled", "rejected"]);

export function AgentReleaseHistory({
  agent,
  currentVersionId,
  draftVersionId,
  onOpenDraft,
  defaultExpanded = true,
}: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const releases = agent.versions
    .filter((version) => releaseStatuses.has(version.lifecycle_status))
    .sort((left, right) => right.version_number - left.version_number);
  const current = releases.find((version) => version.id === currentVersionId);
  const previous = releases.find((version) => version.id !== currentVersionId && version.lifecycle_status === "published");

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [agent.id, defaultExpanded]);

  if (!releases.length && !draftVersionId) return null;

  return (
    <section className="border border-slate-200 bg-slate-50/60 p-3" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-950">
            <History size={15} /> 배포 이력
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {releaseSummary(releases.length, current, previous)}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {draftVersionId && onOpenDraft ? (
            <button className="button h-8 px-2 text-xs" type="button" onClick={onOpenDraft}>
              <RotateCcw size={13} /> 변경 초안 열기
            </button>
          ) : null}
          <button
            className="button h-8 px-2 text-xs"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {expanded ? "접기" : "펼치기"}
          </button>
        </div>
      </div>

      {expanded ? (
        <div>
          {current ? (
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              <ReleaseStat label="현재 운영" version={current} tone="current" />
              <ReleaseStat label="이전 운영" version={previous} tone="previous" />
            </div>
          ) : null}

          <div className="mt-3 grid gap-2">
            {releases.slice(0, 5).map((version) => (
              <ReleaseRow
                key={version.id}
                agent={agent}
                version={version}
                current={version.id === currentVersionId}
              />
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function releaseSummary(releaseCount: number, current?: AgentVersion, previous?: AgentVersion) {
  const parts = [`${releaseCount}개 버전`];
  if (current) parts.push(`현재 v${current.version_number}`);
  if (previous) parts.push(`이전 v${previous.version_number}`);
  return parts.join(" · ");
}

function ReleaseStat({
  label,
  version,
  tone,
}: {
  label: string;
  version?: AgentVersion;
  tone: "current" | "previous";
}) {
  return (
    <div className={`min-w-0 border bg-white p-2 ${tone === "current" ? "border-slate-900" : "border-slate-200"}`} style={{ borderRadius: 7 }}>
      <div className="text-[11px] font-semibold uppercase text-slate-500">{label}</div>
      {version ? (
        <div className="mt-1 flex min-w-0 items-center gap-2 text-sm">
          <span className="font-semibold text-slate-950">v{version.version_number}</span>
          <span className="truncate text-xs text-slate-500">{releaseNote(version) || shortId(version.id)}</span>
        </div>
      ) : (
        <div className="mt-1 text-sm text-slate-400">없음</div>
      )}
    </div>
  );
}

function ReleaseRow({ agent, version, current }: { agent: Agent; version: AgentVersion; current: boolean }) {
  const [copied, setCopied] = useState(false);
  const [showDiffModal, setShowDiffModal] = useState(false);
  const config = releaseConfig(version);
  const previousVersion = useMemo(() => resolvePreviousPublishVersion(agent, version), [agent, version]);
  const diff = useMemo(() => buildAgentVersionDiff(agent, version, previousVersion), [agent, previousVersion, version]);
  const publishedAt = stringValue(config.published_at) || version.updated_at || version.created_at || "";

  async function copyVersionId() {
    await navigator.clipboard?.writeText(version.id);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div
      className={`grid gap-2 border bg-white p-2.5 text-xs ${
        current ? "border-slate-900" : "border-slate-200"
      }`}
      style={{ borderRadius: 7 }}
    >
      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {current ? <CheckCircle2 className="text-emerald-600" size={14} /> : <GitCommitHorizontal className="text-slate-400" size={14} />}
            <span className="font-semibold text-slate-950">v{version.version_number}</span>
            <span className={`border px-1.5 py-0.5 text-[11px] ${current ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600"}`} style={{ borderRadius: 999 }}>
              {current ? "현재 운영" : formatVersionStatus(version.lifecycle_status)}
            </span>
            {version.lifecycle_status === "pending_review" ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-amber-700"><Clock3 size={11} /> 검토 대기</span>
            ) : null}
          </div>
          <div className="mt-1 truncate text-slate-700">{releaseNote(version) || "배포 메모 없음"}</div>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-slate-500">
            <span>Commit {shortId(version.id)}</span>
            {previousVersion ? <span>Prev v{previousVersion.version_number}</span> : null}
            {publishedAt ? <span>배포 {formatDate(publishedAt)}</span> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-1 md:justify-end">
          <button className="button h-8 px-2 text-xs" type="button" onClick={() => setShowDiffModal(true)}>
            <FileDiff size={12} /> 변경점 보기
          </button>
          <button className="button h-8 px-2 text-xs" type="button" onClick={copyVersionId}>
            <Copy size={12} /> {copied ? "복사됨" : "ID 복사"}
          </button>
        </div>
      </div>
      {diff.files.length ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
          <span className="border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-700" style={{ borderRadius: 999 }}>
            {diff.files.length}개 변경
          </span>
          <span className="inline-flex items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700" style={{ borderRadius: 999 }}>
            <Plus size={11} /> {diff.additions}
          </span>
          <span className="inline-flex items-center gap-1 border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700" style={{ borderRadius: 999 }}>
            <Minus size={11} /> {diff.deletions}
          </span>
          {diff.unchangedCount ? (
            <span className="border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600" style={{ borderRadius: 999 }}>
              {diff.unchangedCount}개 동일
            </span>
          ) : null}
        </div>
      ) : (
        <div className="border-t border-slate-100 pt-2 text-xs text-slate-500">이전 버전과 비교 가능한 구성 변경이 없습니다.</div>
      )}
      {showDiffModal ? (
        <VersionDiffModal
          agent={agent}
          version={version}
          previousVersion={previousVersion}
          diff={diff}
          publishedAt={publishedAt}
          onClose={() => setShowDiffModal(false)}
        />
      ) : null}
    </div>
  );
}

function VersionDiffModal({
  agent,
  version,
  previousVersion,
  diff,
  publishedAt,
  onClose,
}: {
  agent: Agent;
  version: AgentVersion;
  previousVersion?: AgentVersion;
  diff: AgentVersionDiff;
  publishedAt: string;
  onClose: () => void;
}) {
  const [activePath, setActivePath] = useState(diff.files[0]?.path ?? diff.allFiles[0]?.path ?? "");
  const activeFile = diff.allFiles.find((file) => file.path === activePath) ?? diff.files[0] ?? diff.allFiles[0];

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-3" role="dialog" aria-modal="true" aria-label="배포 변경점 상세">
      <div className="max-h-[90vh] w-[min(1180px,96vw)] overflow-hidden border border-slate-300 bg-white shadow-2xl" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 font-semibold text-slate-950">
              <FileDiff size={16} /> 변경점 상세
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {agent.name} · {previousVersion ? `v${previousVersion.version_number} -> ` : "첫 배포 -> "}v{version.version_number}
              {publishedAt ? ` · 배포 ${formatDate(publishedAt)}` : ""}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700" style={{ borderRadius: 999 }}>
              변경 {diff.files.length}
            </span>
            <span className="border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-600" style={{ borderRadius: 999 }}>
              동일 {diff.unchangedCount}
            </span>
            <button className="button h-8 px-2 text-xs" type="button" onClick={onClose}>
              <X size={13} /> 닫기
            </button>
          </div>
        </div>

        <div className="grid max-h-[calc(90vh-4.25rem)] min-h-[32rem] overflow-hidden lg:grid-cols-[20rem_minmax(0,1fr)]">
          <div className="min-h-0 border-b border-slate-200 bg-slate-50/70 p-3 lg:border-b-0 lg:border-r">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Rows3 size={13} /> 전체 구성 파일
              </span>
              <span className="text-xs text-slate-500">{diff.allFiles.length}개</span>
            </div>
            <div className="grid max-h-[24rem] gap-2 overflow-auto pr-1 lg:max-h-[calc(90vh-8.5rem)]">
              <FileGroup
                title="변경됨"
                files={diff.allFiles.filter((file) => file.status !== "unchanged")}
                activePath={activeFile?.path}
                onSelect={setActivePath}
              />
              <FileGroup
                title="변경 없음"
                files={diff.allFiles.filter((file) => file.status === "unchanged")}
                activePath={activeFile?.path}
                onSelect={setActivePath}
              />
            </div>
          </div>

          <div className="min-h-0 min-w-0 overflow-hidden bg-white">
            {activeFile ? <SelectedFileDiff file={activeFile} /> : (
              <div className="p-6 text-sm text-slate-500">비교할 구성 파일이 없습니다.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function FileGroup({
  title,
  files,
  activePath,
  onSelect,
}: {
  title: string;
  files: VersionDiffFile[];
  activePath?: string;
  onSelect: (path: string) => void;
}) {
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2 px-1 text-[11px] font-semibold uppercase text-slate-500">
        <span>{title}</span>
        <span>{files.length}</span>
      </div>
      {files.length ? (
        files.map((file) => (
          <button
            key={file.path}
            className={`grid gap-1 border bg-white p-2 text-left text-xs transition-colors hover:border-slate-400 ${
              activePath === file.path ? "border-slate-950 ring-1 ring-slate-950" : "border-slate-200"
            }`}
            style={{ borderRadius: 7 }}
            type="button"
            onClick={() => onSelect(file.path)}
          >
            <span className="flex min-w-0 items-center justify-between gap-2">
              <span className="truncate font-semibold text-slate-900">{file.label}</span>
              <StatusBadge status={file.status} />
            </span>
            <span className="truncate text-slate-500">{file.path}</span>
            <span className="inline-flex items-center gap-2 tabular-nums">
              <span className="text-emerald-700">+{file.additions}</span>
              <span className="text-rose-700">-{file.deletions}</span>
            </span>
          </button>
        ))
      ) : (
        <div className="border border-dashed border-slate-200 bg-white px-2 py-3 text-xs text-slate-400" style={{ borderRadius: 7 }}>
          해당 파일 없음
        </div>
      )}
    </div>
  );
}

function SelectedFileDiff({ file }: { file: VersionDiffFile }) {
  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <FileText size={14} className="shrink-0 text-slate-500" />
            <span className="truncate text-sm font-semibold text-slate-950">{file.path}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <StatusBadge status={file.status} />
            <span>{file.kind}</span>
            <span className="text-emerald-700">+{file.additions}</span>
            <span className="text-rose-700">-{file.deletions}</span>
          </div>
        </div>
      </div>
      <div className="min-h-0 overflow-auto bg-white">
        <DiffTable lines={file.lines} status={file.status} />
      </div>
    </div>
  );
}

function DiffTable({ lines, status }: { lines: DiffLine[]; status: DiffFileStatus }) {
  if (!lines.length) {
    return (
      <div className="p-5 text-sm text-slate-500">
        {status === "unchanged" ? "이 구성 파일은 이전 버전과 동일합니다." : "표시할 변경 라인이 없습니다."}
      </div>
    );
  }
  return (
    <div className="min-w-[44rem] font-mono text-xs leading-5">
      {lines.map((line, index) =>
        line.type === "omitted" ? (
          <div key={`omitted-${index}`} className="grid grid-cols-[3.25rem_3.25rem_minmax(0,1fr)] border-b border-slate-100 bg-slate-50 text-slate-400">
            <span />
            <span />
            <span className="px-3 py-1">... {line.count} unchanged lines</span>
          </div>
        ) : (
          <div key={`${line.type}-${index}`} className={`grid grid-cols-[3.25rem_3.25rem_minmax(0,1fr)] border-b border-slate-100 ${lineClass(line.type)}`}>
            <span className="select-none border-r border-slate-100 px-2 text-right tabular-nums text-slate-400">{line.oldLine ?? ""}</span>
            <span className="select-none border-r border-slate-100 px-2 text-right tabular-nums text-slate-400">{line.newLine ?? ""}</span>
            <code className="min-w-0 whitespace-pre-wrap break-words px-3">{prefixFor(line.type)}{line.text || " "}</code>
          </div>
        ),
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: DiffFileStatus }) {
  return (
    <span className={`shrink-0 border px-1.5 py-0.5 text-[11px] font-medium ${statusBadgeClass(status)}`} style={{ borderRadius: 999 }}>
      {statusText(status)}
    </span>
  );
}

function statusBadgeClass(status: DiffFileStatus) {
  if (status === "added") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "removed") return "border-rose-200 bg-rose-50 text-rose-700";
  if (status === "modified") return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
}

function statusText(status: DiffFileStatus) {
  if (status === "added") return "신규";
  if (status === "removed") return "삭제";
  if (status === "modified") return "수정";
  return "동일";
}

function lineClass(type: "context" | "added" | "removed") {
  if (type === "added") return "bg-emerald-50 text-emerald-950";
  if (type === "removed") return "bg-rose-50 text-rose-950";
  return "bg-white text-slate-700";
}

function prefixFor(type: "context" | "added" | "removed") {
  if (type === "added") return "+ ";
  if (type === "removed") return "- ";
  return "  ";
}

function releaseConfig(version: AgentVersion) {
  return version.runtime_config_json ?? {};
}

function releaseNote(version: AgentVersion) {
  return stringValue(releaseConfig(version).release_note);
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}

function shortId(value: string) {
  return value.slice(0, 8);
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
