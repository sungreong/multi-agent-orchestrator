import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../../api/client";
import { FileDiff, FileText, Minus, Plus, Rows3 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Agent, AgentVersion } from "../../types/domain";
import { StatusBadge } from "./AdminUi";
import {
  buildAgentVersionDiff,
  resolvePreviousPublishVersion,
  type DiffFileStatus,
  type DiffLine,
  type VersionDiffFile,
} from "./agentVersionDiff";

type Props = {
  agent: Agent;
  reviewVersion: AgentVersion;
};

async function fullVersion(version: AgentVersion) {
  const content = await apiFetch<{ system_prompt: string; documents: Record<string, string> }>(
    `/api/agents/${version.agent_id}/versions/${version.id}/release-content`,
  );
  return { ...version, system_prompt: content.system_prompt, prompt_assets: version.prompt_assets.map(
    asset => ({ ...asset, content_text: content.documents[asset.id] ?? asset.content_text }),
  ) };
}

export function AgentVersionDiffViewer({ agent, reviewVersion }: Props) {
  const previous = resolvePreviousPublishVersion(agent, reviewVersion);
  const diff = useQuery({
    queryKey: ["release-content", agent.id, reviewVersion.id, previous?.id, reviewVersion.updated_at,
      reviewVersion.prompt_assets.map(a => [a.id, a.checksum, a.usage_mode, a.document_meta])],
    queryFn: async () => Promise.all([fullVersion(reviewVersion), previous ? fullVersion(previous) : undefined]),
    staleTime: 30_000, retry: 1,
  });
  if (diff.isError) return <p role="alert" className="p-3 text-sm">원문을 불러오지 못했습니다.
    <button className="button ml-2" onClick={() => void diff.refetch()}>다시 시도</button></p>;
  if (!diff.data) return <p role="status" className="p-3 text-sm">배포 변경 내역을 확인하고 있습니다.</p>;
  return <FullDiff agent={agent} reviewVersion={diff.data[0]} previousVersion={diff.data[1]}/>;
}

function FullDiff({ agent, reviewVersion, previousVersion }: Props & { previousVersion?: AgentVersion }) {
  const diff = useMemo(
    () => buildAgentVersionDiff(agent, reviewVersion, previousVersion),
    [agent, previousVersion, reviewVersion],
  );
  const [activePath, setActivePath] = useState(diff.files[0]?.path ?? diff.allFiles[0]?.path ?? "");
  const activeFile = diff.allFiles.find((file) => file.path === activePath) ?? diff.files[0] ?? diff.allFiles[0];

  useEffect(() => {
    setActivePath(diff.files[0]?.path ?? diff.allFiles[0]?.path ?? "");
  }, [diff.allFiles.length, diff.currentVersion.id, diff.previousVersion?.id, diff.files.length]);

  return (
    <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 font-semibold text-slate-950">
            <FileDiff size={16} /> 배포 변경 내역
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {previousVersion
              ? `기준 v${previousVersion.version_number} → ${reviewVersion.lifecycle_status === "draft" ? "초안 " : ""}v${reviewVersion.version_number}`
              : "이 에이전트의 첫 배포라 모든 구성 파일이 신규 항목으로 표시됩니다."}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <StatusBadge tone={diff.files.length ? "amber" : "green"}>
            {diff.files.length ? `${diff.files.length}개 변경` : "변경 없음"}
          </StatusBadge>
          <span className="inline-flex h-6 items-center gap-1 border border-emerald-200 bg-emerald-50 px-2 text-xs font-medium text-emerald-700" style={{ borderRadius: 999 }}>
            <Plus size={12} /> {diff.additions}
          </span>
          <span className="inline-flex h-6 items-center gap-1 border border-rose-200 bg-rose-50 px-2 text-xs font-medium text-rose-700" style={{ borderRadius: 999 }}>
            <Minus size={12} /> {diff.deletions}
          </span>
        </div>
      </div>

      {["release_note", "review_comment"].map(field => {
        const text = reviewVersion.runtime_config_json?.[field];
        return typeof text === "string" && text.trim() && reviewVersion.lifecycle_status !== "draft"
          ? <p className="mt-2 whitespace-pre-wrap break-words text-sm" key={field}>
            <strong>{field === "release_note" ? "요청 메모" : "운영자 의견"}</strong> · {text}
          </p> : null;
      })}
      <div className="mt-3 grid gap-2 border-y border-slate-200 py-2 text-xs text-slate-500 sm:grid-cols-4">
        <Metric label="수정" value={diff.modifiedCount} />
        <Metric label="추가" value={diff.addedCount} />
        <Metric label="삭제" value={diff.removedCount} />
        <Metric label="동일" value={diff.unchangedCount} />
      </div>

      {activeFile ? (
        <div className="mt-3 grid min-h-[24rem] gap-3 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="min-w-0 border border-slate-200 bg-slate-50 p-2" style={{ borderRadius: 8 }}>
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Rows3 size={13} /> 전체 파일
              </span>
              <span className="text-xs text-slate-500">{diff.allFiles.length}개</span>
            </div>
            <div className="grid max-h-[28rem] gap-1 overflow-auto pr-1">
              {diff.allFiles.map((file) => (
                <button
                  key={file.path}
                  className={`grid gap-1 border bg-white p-2 text-left text-xs transition-colors hover:border-slate-400 ${
                    file.path === activeFile.path ? "border-slate-950 ring-1 ring-slate-950" : "border-slate-200"
                  }`}
                  style={{ borderRadius: 7 }}
                  type="button"
                  onClick={() => setActivePath(file.path)}
                >
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <span className="truncate font-semibold text-slate-900">{file.label}</span>
                    <StatusDot status={file.status} />
                  </span>
                  <span className="truncate text-slate-500">{file.path}</span>
                  <span className="inline-flex items-center gap-2 tabular-nums">
                    <span className="text-emerald-700">+{file.additions}</span>
                    <span className="text-rose-700">-{file.deletions}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="min-w-0 overflow-hidden border border-slate-200 bg-white" style={{ borderRadius: 8 }}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText size={14} className="shrink-0 text-slate-500" />
                  <span className="truncate text-sm font-semibold text-slate-950">{activeFile.path}</span>
                </div>
                <div className="mt-0.5 text-xs text-slate-500">{statusText(activeFile.status)} · {activeFile.kind}</div>
              </div>
              <div className="inline-flex shrink-0 items-center gap-2 text-xs tabular-nums">
                <span className="text-emerald-700">+{activeFile.additions}</span>
                <span className="text-rose-700">-{activeFile.deletions}</span>
              </div>
            </div>
            <div className="max-h-[34rem] overflow-auto bg-white">
              <DiffTable lines={activeFile.lines} />
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-3 border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600" style={{ borderRadius: 8 }}>
          이전 운영 버전과 검토 버전의 프롬프트, 모델, 대표 질문, 문서, Tool 구성이 같습니다.
        </div>
      )}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      <span>{label}</span>
      <span className="font-semibold tabular-nums text-slate-950">{value}</span>
    </div>
  );
}

function DiffTable({ lines }: { lines: DiffLine[] }) {
  if (!lines.length) {
    return <div className="p-4 text-sm text-slate-500">표시할 변경 라인이 없습니다.</div>;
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

function StatusDot({ status }: { status: DiffFileStatus }) {
  return (
    <span className={`h-2.5 w-2.5 shrink-0 ${statusDotClass(status)}`} style={{ borderRadius: 999 }} title={statusText(status)} />
  );
}

function statusDotClass(status: DiffFileStatus) {
  if (status === "added") return "bg-emerald-500";
  if (status === "removed") return "bg-rose-500";
  if (status === "modified") return "bg-amber-500";
  return "bg-slate-300";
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
