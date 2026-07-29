import { Database, FileText, Search, Trash2, Upload } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { getRuntimeSettings } from "../api/endpoints";
import { HelpLabel, HelpGuideIcon } from "./ContextHelp";
import { RagSearchModal } from "./RagSearchModal";
import type { PromptAsset } from "../types/domain";

type AssetUsageMode = "prompt_context" | "rag";
type DocumentSearchMode = "rag" | "grep";

type Props = {
  agentId: string;
  versionId?: string;
  assets: PromptAsset[];
  canManage: boolean;
  assetUsageMode: AssetUsageMode;
  textAssetTitle: string;
  textAssetContent: string;
  ragStatus: string;
  onAssetUsageModeChange: (mode: AssetUsageMode) => void;
  onFileUpload: (file: File) => Promise<void>;
  onRebuildRag: () => Promise<void>;
  onTextAssetTitleChange: (value: string) => void;
  onTextAssetContentChange: (value: string) => void;
  onAddTextAsset: () => Promise<void>;
  onRemoveAsset: (assetId: string) => Promise<void>;
  onChangeAssetMode: (assetId: string, mode: AssetUsageMode) => Promise<void>;
  onPromoteAsset: (assetId: string) => Promise<void>;
};

export function AgentDocumentsPanel({
  agentId,
  versionId,
  assets,
  canManage,
  assetUsageMode,
  textAssetTitle,
  textAssetContent,
  ragStatus,
  onAssetUsageModeChange,
  onFileUpload,
  onRebuildRag,
  onTextAssetTitleChange,
  onTextAssetContentChange,
  onAddTextAsset,
  onRemoveAsset,
  onChangeAssetMode,
  onPromoteAsset,
}: Props) {
  const [ragSearchOpen, setRagSearchOpen] = useState(false);
  const [searchMode, setSearchMode] = useState<DocumentSearchMode>("rag");
  const { data: runtimeSettings } = useQuery({ queryKey: ["runtime-settings"], queryFn: getRuntimeSettings });
  const ragAssets = assets.filter((asset) => asset.usage_mode === "rag");
  const grepAssets = ragAssets.filter((asset) => ["md", "markdown", "txt", "text"].includes(asset.file_type));
  const allowedExtensions = runtimeSettings?.prompt_asset_allowed_extensions ?? "md,txt";
  const canAddByDocumentLimit = !runtimeSettings || assets.length < runtimeSettings.max_prompt_assets_per_agent;
  const canAddByRagLimit =
    assetUsageMode !== "rag" || !runtimeSettings || ragAssets.length < runtimeSettings.max_rag_assets_per_agent;
  const canAddAsset = canManage && canAddByDocumentLimit && canAddByRagLimit;
  const textTooLarge = Boolean(runtimeSettings && textAssetContent.length > runtimeSettings.max_prompt_asset_chars);

  function openSearch(mode: DocumentSearchMode) {
    setSearchMode(mode);
    setRagSearchOpen(true);
  }

  return (
    <div className="grid gap-4">
      <section className="grid gap-3 border border-slate-200 bg-slate-50 p-3" style={{ borderRadius: 6 }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <HelpLabel label="문서" guideKey="studio.agent.documents" />
          <select
            className="select-input select-input-md w-full sm:w-52"
            value={assetUsageMode}
            disabled={!canManage}
            onChange={(event) => onAssetUsageModeChange(event.target.value as AssetUsageMode)}
          >
            <option value="rag">RAG 검색 문서</option>
            <option value="prompt_context">프롬프트에 직접 포함</option>
          </select>
        </div>
        {canManage ? (
          <>
            <div className="grid gap-2 border border-slate-200 bg-white p-3 text-xs text-slate-600" style={{ borderRadius: 6 }}>
              <div className="font-semibold text-slate-800">Admin 문서 정책</div>
              <div className="grid gap-2 sm:grid-cols-4">
                <span>문서 {assets.length}/{runtimeSettings?.max_prompt_assets_per_agent ?? "-"}</span>
                <span>RAG {ragAssets.length}/{runtimeSettings?.max_rag_assets_per_agent ?? "-"}</span>
                <span>확장자 {allowedExtensions}</span>
                <span>파싱 {formatParseMode(runtimeSettings?.prompt_asset_parse_mode)}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <label className={`button cursor-pointer ${!canAddAsset ? "pointer-events-none opacity-50" : ""}`}>
                <Upload size={16} /> 문서 업로드
                <input
                  type="file"
                  accept={allowedExtensions
                    .split(",")
                    .map((item) => `.${item.trim().replace(/^\./, "")}`)
                    .join(",")}
                  className="hidden"
                  disabled={!canAddAsset}
                  onChange={(event) => event.target.files?.[0] && onFileUpload(event.target.files[0])}
                />
              </label>
              <button className="button" onClick={onRebuildRag}>
                <Database size={16} /> RAG 인덱스 재생성
              </button>
            </div>
            {ragStatus ? <div className="text-xs text-slate-600">{ragStatus}</div> : null}
            <div className="grid gap-2">
              <input
                className="input"
                value={textAssetTitle}
                onChange={(event) => onTextAssetTitleChange(event.target.value)}
                placeholder="문서 이름.md"
              />
              <textarea
                className="input min-h-24"
                value={textAssetContent}
                onChange={(event) => onTextAssetContentChange(event.target.value)}
                placeholder="직접 등록할 md/txt 내용을 입력"
                maxLength={runtimeSettings?.max_prompt_asset_chars}
              />
              {textTooLarge ? <div className="text-xs text-rose-600">문서 글자 수가 Admin 한도를 초과했습니다.</div> : null}
              {!canAddByDocumentLimit || !canAddByRagLimit ? (
                <div className="text-xs text-amber-700">Admin 문서 개수 한도에 도달했습니다.</div>
              ) : null}
              <button className="button" onClick={onAddTextAsset} disabled={!textAssetContent.trim() || !canAddAsset || textTooLarge}>
                <FileText size={16} /> 텍스트 문서 등록
              </button>
            </div>
          </>
        ) : (
          <div className="border border-dashed border-slate-300 bg-white p-3 text-sm text-slate-500" style={{ borderRadius: 6 }}>
            선택한 버전의 문서는 보기 전용입니다.
          </div>
        )}
      </section>

      <section className="grid gap-2">
        <div className="text-sm text-slate-600">문서 자산: {assets.length}</div>
        {assets.map((asset) => (
          <div key={asset.id} className="grid min-w-0 gap-2 border border-slate-200 p-2 text-sm" style={{ borderRadius: 6 }}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-medium">{asset.file_name}</div>
                <div className="truncate text-xs text-slate-500" title={asset.content_path || "legacy"}>
                  {asset.source_type} · {formatAssetMode(asset.usage_mode)} · {asset.content_path || "legacy"}
                </div>
              </div>
              <button
                className="button h-8 shrink-0 px-2 text-xs"
                disabled={!canManage}
                onClick={() => onRemoveAsset(asset.id)}
              >
                <Trash2 size={13} /> 삭제
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                className="select-input select-input-sm w-full text-xs sm:w-44"
                value={asset.usage_mode === "system_prompt" ? "prompt_context" : asset.usage_mode}
                onChange={(event) => onChangeAssetMode(asset.id, event.target.value as AssetUsageMode)}
                disabled={!canManage || asset.usage_mode === "system_prompt"}
              >
                <option value="rag">RAG 검색 문서</option>
                <option value="prompt_context">프롬프트 포함</option>
              </select>
              <button
                className="button h-8 px-2 text-xs"
                disabled={!canManage}
                onClick={() => onPromoteAsset(asset.id)}
              >
                시스템 프롬프트로 사용
              </button>
            </div>
          </div>
        ))}
        {!assets.length ? (
          <div className="border border-dashed border-slate-300 p-3 text-sm text-slate-500" style={{ borderRadius: 6 }}>
            등록된 문서가 없습니다.
          </div>
        ) : null}
      </section>

      <section className="grid gap-3 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 font-medium">
              문서 검색 테스트 <HelpGuideIcon guideKey="studio.agent.documents" />
            </div>
            <div className="mt-1 text-xs text-slate-500">RAG 의미 검색과 Grep 키워드 검색을 같은 문서 필터로 각각 검증합니다.</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className="button button-primary"
              disabled={!versionId || !ragAssets.length}
              onClick={() => openSearch("rag")}
            >
              <Search size={16} /> RAG 조회 열기
            </button>
            <button
              className="button"
              disabled={!versionId || !grepAssets.length}
              onClick={() => openSearch("grep")}
            >
              <Search size={16} /> Grep 조회 열기
            </button>
          </div>
        </div>
        <div className="grid gap-2 text-xs text-slate-500 sm:grid-cols-4">
          <span>RAG 문서 {ragAssets.length}</span>
          <span>Grep 가능 {grepAssets.length}</span>
          <span>문서별 필터</span>
          <span>테이블 결과</span>
        </div>
      </section>

      <RagSearchModal
        agentId={agentId}
        versionId={versionId}
        assets={assets}
        mode={searchMode}
        open={ragSearchOpen}
        onClose={() => setRagSearchOpen(false)}
      />
    </div>
  );
}

function formatAssetMode(mode: string) {
  if (mode === "rag") return "RAG 검색";
  if (mode === "system_prompt") return "시스템 프롬프트";
  return "프롬프트 포함";
}

function formatParseMode(mode?: string) {
  if (mode === "compact_whitespace") return "공백 정리";
  if (mode === "markdown_sections") return "Markdown 섹션";
  return "원문 유지";
}
