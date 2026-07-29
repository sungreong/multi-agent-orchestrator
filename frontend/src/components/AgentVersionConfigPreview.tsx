import { CopyPlus, FileText, FolderOpen, Loader2, Settings2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getCompiledPromptPreview } from "../api/endpoints";
import type { AgentVersion } from "../types/domain";

type Props = {
  agentId: string;
  version?: AgentVersion;
  canCreateManagementDraft: boolean;
  creatingManagementDraft: boolean;
  hasDraftVersion: boolean;
  onCreateManagementDraft: () => void;
  onOpenDraftVersion: () => void;
};

export function AgentVersionConfigPreview({
  agentId,
  version,
  canCreateManagementDraft,
  creatingManagementDraft,
  hasDraftVersion,
  onCreateManagementDraft,
  onOpenDraftVersion,
}: Props) {
  const preview = useQuery({
    queryKey: ["compiled-prompt-preview", agentId, version?.id],
    queryFn: () => getCompiledPromptPreview(agentId, version?.id),
    enabled: Boolean(version?.id),
  });
  const toolNames = version?.tools.map((tool) => tool.name).join(", ") || "없음";
  const documentCount = version?.prompt_assets.length ?? 0;
  const questionCount = version?.example_questions.length ?? 0;

  return (
    <section className="grid gap-3 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-950">
            <Settings2 size={16} /> 운영 구성 상세
          </div>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            실제 실행에 들어가는 지시문, 문서 컨텍스트, 연결 Tool을 읽기 전용으로 확인합니다.
          </p>
        </div>
        {hasDraftVersion ? (
          <button className="button h-9" type="button" onClick={onOpenDraftVersion}>
            <FolderOpen size={15} /> 관리 초안 열기
          </button>
        ) : (
          <button
            className="button button-primary h-9"
            type="button"
            disabled={!canCreateManagementDraft || creatingManagementDraft}
            title={canCreateManagementDraft ? "운영 버전을 같은 Agent의 내 초안으로 복사합니다." : "관리자만 운영 버전에서 초안을 만들 수 있습니다."}
            onClick={onCreateManagementDraft}
          >
            <CopyPlus size={15} /> {creatingManagementDraft ? "생성 중" : "관리용 초안 만들기"}
          </button>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <ConfigMetric label="문서" value={`${documentCount}개`} />
        <ConfigMetric label="Tool" value={`${version?.tools.length ?? 0}개`} />
        <ConfigMetric label="예시 질문" value={`${questionCount}개`} />
      </div>

      <div className="border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-600" style={{ borderRadius: 6 }}>
        <div className="flex items-start gap-2">
          <FileText className="mt-0.5 shrink-0 text-slate-500" size={14} />
          <div className="min-w-0">
            <span className="font-semibold text-slate-800">연결 Tool</span>
            <span className="ml-2 break-words">{toolNames}</span>
          </div>
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2 text-xs text-slate-500">
          <span>컴파일된 실행 프롬프트</span>
          {preview.data ? <span>{preview.data.character_count.toLocaleString()}자</span> : null}
        </div>
        <pre
          className="max-h-96 overflow-auto whitespace-pre-wrap border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-700"
          style={{ borderRadius: 6 }}
        >
          {preview.isLoading ? (
            <span className="inline-flex items-center gap-2 text-slate-500">
              <Loader2 className="animate-spin" size={14} /> 구성 원문을 불러오는 중입니다.
            </span>
          ) : preview.error ? (
            "구성 원문을 불러오지 못했습니다."
          ) : (
            preview.data?.compiled_prompt || "표시할 구성 원문이 없습니다."
          )}
        </pre>
      </div>
    </section>
  );
}

function ConfigMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-slate-200 bg-slate-50 px-3 py-2" style={{ borderRadius: 6 }}>
      <div className="text-[11px] font-medium uppercase text-slate-500">{label}</div>
      <div className="mt-1 text-sm font-semibold text-slate-950">{value}</div>
    </div>
  );
}
