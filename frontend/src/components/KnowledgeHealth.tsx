import { RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { apiFetch } from "../api/client";

type AssetHealth = {
  prompt_asset_id: string;
  file_name: string;
  usage_mode: string;
  status: "fresh" | "missing" | "stale" | "outdated" | "orphaned" | "error";
  reasons: string[];
  stored_chunks: number;
  expected_chunks: number;
  source_missing: boolean;
};

type KnowledgeHealthData = {
  agent_id: string;
  version_id: string;
  reindex_target_version_id: string;
  reindexable: boolean;
  healthy: boolean;
  counts: Record<string, number>;
  assets: AssetHealth[];
};

type Props = {
  agentId: string;
  versionId?: string;
  canManage: boolean;
  onReindex: () => Promise<void>;
  refreshKey?: string;
};

const STATUS_LABEL: Record<AssetHealth["status"], string> = {
  fresh: "최신",
  missing: "인덱스 없음",
  stale: "원본 변경됨",
  outdated: "설정 변경됨",
  orphaned: "불필요한 청크",
  error: "점검 오류",
};

const REASON_LABEL: Record<string, string> = {
  no_chunks: "저장된 청크가 없습니다.",
  chunk_index_gap: "청크 순번이 누락되었습니다.",
  chunk_checksum_mismatch: "청크 체크섬이 내용과 다릅니다.",
  source_changed: "원본 문서 내용이 인덱스와 다릅니다.",
  chunking_config_changed: "현재 청킹 설정과 청크 구성이 다릅니다.",
  embedding_profile_changed: "임베딩 모델 설정이 변경되었습니다.",
  non_rag_asset_has_chunks: "RAG 문서가 아닌데 청크가 남아 있습니다.",
  chunk_limit_exceeded: "청크 수가 Admin 한도를 초과합니다.",
  source_file_missing: "원본 파일을 찾을 수 없어 저장된 텍스트를 사용합니다.",
  source_empty: "원본이 비어 있는데 청크가 남아 있습니다.",
};

export function KnowledgeHealth({ agentId, versionId, canManage, onReindex, refreshKey }: Props) {
  const [reindexing, setReindexing] = useState(false);
  const query = useQuery({
    queryKey: ["knowledge-health", agentId, versionId ?? "", refreshKey ?? ""],
    queryFn: () =>
      apiFetch<KnowledgeHealthData>(
        `/api/agents/${agentId}/rag/health${versionId ? `?version_id=${encodeURIComponent(versionId)}` : ""}`,
      ),
    enabled: Boolean(agentId),
  });
  const data = query.data;

  async function reindex() {
    setReindexing(true);
    try {
      await onReindex();
      await query.refetch();
    } finally {
      setReindexing(false);
    }
  }

  return (
    <section className="grid gap-2 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-medium">인덱스 최신성</div>
        <div className="flex gap-2">
          <button className="button h-8 px-2 text-xs" onClick={() => query.refetch()} disabled={query.isFetching}>
            <RefreshCw size={13} /> 다시 점검
          </button>
          {canManage ? (
            <button
              className="button button-primary h-8 px-2 text-xs"
              onClick={reindex}
              disabled={reindexing || !data?.reindexable}
              title={data && !data.reindexable ? "재생성은 현재 작업 버전에만 적용됩니다." : undefined}
            >
              <RefreshCw size={13} /> {reindexing ? "재생성 중" : "재색인"}
            </button>
          ) : null}
        </div>
      </div>
      {query.isLoading ? <div className="text-xs text-slate-500">점검 중입니다.</div> : null}
      {query.isError ? <div className="text-xs text-rose-600">인덱스 상태를 불러오지 못했습니다.</div> : null}
      {data ? (
        <>
          <div className={`text-xs ${data.healthy ? "text-emerald-700" : "text-amber-700"}`}>
            {data.healthy ? "모든 RAG 문서가 최신 상태입니다." : "재색인이 필요한 문서가 있습니다."}
          </div>
          {data.assets.map((asset) => (
            <div key={asset.prompt_asset_id} className="grid gap-1 border border-slate-100 p-2 text-xs" style={{ borderRadius: 6 }}>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{asset.file_name}</span>
                <span className={asset.status === "fresh" ? "text-emerald-700" : "text-amber-700"}>
                  {STATUS_LABEL[asset.status] ?? asset.status}
                </span>
              </div>
              <div className="text-slate-500">
                청크 {asset.stored_chunks} / 기대 {asset.expected_chunks}
              </div>
              {asset.reasons.map((reason) => (
                <div key={reason} className="text-slate-600">
                  · {REASON_LABEL[reason] ?? reason}
                </div>
              ))}
            </div>
          ))}
          {!data.assets.length ? <div className="text-xs text-slate-500">점검할 RAG 문서가 없습니다.</div> : null}
        </>
      ) : null}
    </section>
  );
}
