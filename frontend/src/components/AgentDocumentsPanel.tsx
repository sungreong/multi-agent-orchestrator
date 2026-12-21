import { blankLabels, documentDate, DocumentLabels, LabelBadges, labelsFrom, matchesDocument, readLabels } from "./DocumentLabels";
import type { Labels } from "./DocumentLabels";
import { Database, FileText, History, Pencil, Search, Trash2, Upload } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DocumentRevisions, nameKey, readReplacement, useDocumentHistory } from "./DocumentRevisions";
import { getRuntimeSettings } from "../api/endpoints";
import { HelpLabel, HelpGuideIcon } from "./ContextHelp";
import { KnowledgeHealth } from "./KnowledgeHealth";
import { RagSearchModal } from "./RagSearchModal";
import type { PromptAsset } from "../types/domain";

type AssetUsageMode = "prompt_context" | "rag";
type DocumentSearchMode = "rag" | "grep";

type Props = {
  agentId: string;
  versionId?: string;
  assets: PromptAsset[];
  publishedAssets?: PromptAsset[];
  canManage: boolean;
  assetUsageMode: AssetUsageMode;
  textAssetTitle: string;
  textAssetContent: string;
  ragStatus: string;
  onAssetUsageModeChange: (mode: AssetUsageMode) => void;
  onFileUpload: (file: File, labels: Labels) => Promise<void>;
  onRebuildRag: () => Promise<void>;
  onTextAssetTitleChange: (value: string) => void;
  onTextAssetContentChange: (value: string) => void;
  onAddTextAsset: (labels: Labels) => Promise<void>;
  onRemoveAsset: (assetId: string) => Promise<void>;
  onChangeAssetMode: (assetId: string, mode: AssetUsageMode) => Promise<void>;
  onPromoteAsset: (assetId: string) => Promise<void>;
};

export function AgentDocumentsPanel({
  agentId,
  versionId,
  assets,
  publishedAssets,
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
  const [labels, setLabels] = useState(blankLabels);
  const [filter, setFilter] = useState("");
  const visible = assets.filter(a => matchesDocument(a, filter));
  async function register(file?: File) {
    const data = labelsFrom(labels);
    if (data.keywords.length > 20 || data.keywords.some(t => t.length > 40)) throw new Error("키워드는 최대 20개, 각각 40자까지 입력하세요.");
    if (file) await onFileUpload(file, data);
    else await onAddTextAsset(data);
    setLabels(blankLabels);
    setFilter("");
  }
  const [viewer, setViewer] = useState<{ initial?: PromptAsset; replacement?: string }>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const history = useDocumentHistory(agentId, canManage);
  async function mutate(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setIssue("");
    try {
      await work();
      await history.refetch();
    } catch (e) {
      setIssue(e instanceof Error ? e.message : "문서 변경을 저장하지 못했습니다.");
    } finally { setBusy(false); }
  }
  const [ragSearchOpen, setRagSearchOpen] = useState(false);
  const [searchMode, setSearchMode] = useState<DocumentSearchMode>("rag");
  const { data: runtimeSettings } = useQuery({ queryKey: ["runtime-settings"], queryFn: getRuntimeSettings });
  const ragAssets = assets.filter((asset) => asset.usage_mode === "rag");
  const grepAssets = ragAssets.filter((asset) => ["md", "markdown", "txt", "text"].includes(asset.file_type));
  const allowedExtensions = runtimeSettings?.prompt_asset_allowed_extensions ?? "md,txt";
  const canAddByDocumentLimit = !runtimeSettings || assets.length < runtimeSettings.max_prompt_assets_per_agent;
  const canAddByRagLimit =
    assetUsageMode !== "rag" || !runtimeSettings || ragAssets.length < runtimeSettings.max_rag_assets_per_agent;
  const duplicate = (name: string) => assets.find(a => nameKey(a.file_name) === nameKey(name));
  function documentStatus(asset: PromptAsset) {
    if (!canManage) return "";
    const sameLabels = (item: Pick<PromptAsset, "document_meta">) =>
      JSON.stringify(readLabels(item)) === JSON.stringify(readLabels(asset));
    const latest = history.data?.find(row => nameKey(row.file_name) === nameKey(asset.file_name) &&
      row.checksum === asset.checksum && row.usage_mode === asset.usage_mode && row.action !== "deleted" && sameLabels(row));
    const published = publishedAssets?.find(a => nameKey(a.file_name) === nameKey(asset.file_name));
    const label = !published ? "미배포" : published.checksum === asset.checksum && published.usage_mode === asset.usage_mode && sameLabels(published)
      ? "운영본과 동일" : "운영본과 다름";
    return " · " + (latest ? "문서 v" + latest.revision_number + " · " : "") + label;
  }
  const textName = textAssetTitle.trim();
  const existing = duplicate(/\.(md|txt)$/i.test(textName) ? textName : textName + ".md");
  const canAddAsset = canManage && canAddByDocumentLimit && canAddByRagLimit && !busy;
  const textTooLarge = Boolean(runtimeSettings && textAssetContent.length > runtimeSettings.max_prompt_asset_chars);

  function openSearch(mode: DocumentSearchMode) {
    setSearchMode(mode);
    setRagSearchOpen(true);
  }

  return (
    <div className="grid gap-4">
      {viewer && versionId && <DocumentRevisions limits={runtimeSettings} agentId={agentId} versionId={versionId} canManage={canManage}
        assets={assets} revisions={canManage ? history.data ?? [] : []} initial={viewer.initial}
        replacement={viewer.replacement} proposed={viewer.replacement !== undefined ? labels : undefined}
        onClose={saved => {
          if (saved && viewer.replacement !== undefined) setLabels(blankLabels);
          setViewer(undefined);
        }} />}
      {issue && <p role="alert" className="break-words rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{issue}</p>}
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
              <div className="font-semibold text-slate-800">등록 가능한 문서</div>
              <div className="grid gap-2 sm:grid-cols-4">
                <span>문서 {assets.length}/{runtimeSettings?.max_prompt_assets_per_agent ?? "-"}</span>
                <span>RAG {ragAssets.length}/{runtimeSettings?.max_rag_assets_per_agent ?? "-"}</span>
                <span>확장자 {allowedExtensions}</span>
                <span>파싱 {formatParseMode(runtimeSettings?.prompt_asset_parse_mode)}</span>
              </div>
            </div>
            <DocumentLabels input={labels} onChange={setLabels} disabled={busy} />
            <div className="flex flex-wrap gap-2">
              <label className={`button cursor-pointer ${busy ? "pointer-events-none opacity-50" : ""}`}>
                <Upload size={16} /> 문서 업로드
                <input
                  type="file"
                  accept={allowedExtensions
                    .split(",")
                    .map((item) => `.${item.trim().replace(/^\./, "")}`)
                    .join(",")}
                  className="hidden"
                  disabled={busy}
                  onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    void mutate(async () => {
                      const initial = duplicate(file.name);
                      if (!initial && !canAddAsset) throw new Error("문서 개수 한도에 도달했습니다. 기존 문서와 같은 이름으로 교체할 수 있습니다.");
                      if (!initial) return register(file);
                      if (initial.usage_mode === "system_prompt") throw new Error("지시문으로 사용 중인 문서입니다.");
                      const replacement = await readReplacement(file, runtimeSettings);
                      setViewer({ initial, replacement });
                    });
                  }}
                />
              </label>
              <button className="button" disabled={busy} onClick={() => void mutate(onRebuildRag)}>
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
                <div className="text-xs text-amber-700">문서 개수 한도에 도달했습니다. 같은 이름의 파일로 기존 문서를 교체할 수 있습니다.</div>
              ) : null}
              {existing && textAssetContent && <p className="text-xs text-amber-800">같은 이름의 문서가 있습니다. 기존 용도는 유지되며 변경 내용을 확인한 뒤 저장합니다.</p>}
              <button className="button" onClick={() => existing ? setViewer({ initial: existing, replacement: textAssetContent }) : void mutate(() => register())}
                disabled={!textName || !textAssetContent.trim() || busy || (!existing && !canAddAsset) || existing?.usage_mode === "system_prompt" || textTooLarge}>
                <FileText size={16} /> {existing && textAssetContent ? "기존 문서와 비교" : "텍스트 문서 등록"}
              </button>
            </div>
          </>
        ) : (
          <div className="border border-dashed border-slate-300 bg-white p-3 text-sm text-slate-500" style={{ borderRadius: 6 }}>
            선택한 버전의 문서는 보기 전용입니다.
          </div>
        )}
      </section>

      <KnowledgeHealth
        agentId={agentId}
        versionId={versionId}
        canManage={canManage}
        onReindex={onRebuildRag}
        refreshKey={`${assets.map((asset) => `${asset.id}:${asset.usage_mode}:${asset.checksum ?? ""}`).join("|")}#${ragStatus}`}
      />

      <section className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <strong>등록 문서 {assets.length}개</strong>
          {canManage && <button className="button" disabled={busy || history.isPending}
            onClick={() => history.isError ? void history.refetch() : setViewer({})}>
            <History size={15} /> {history.isError ? "이력 다시 불러오기" : "전체 이력 · 삭제 문서 복원"}
          </button>}
        </div>
        {canManage && <p className="text-xs leading-5 text-slate-600">수정과 삭제는 초안에만 적용됩니다. 이전 내용은 문서 이력에서 복원할 수 있습니다.</p>}
        {assets.length > 0 && <input type="search" className="input" aria-label="등록 문서 검색"
          placeholder="파일명, 버전 태그, 키워드로 찾기" value={filter} onChange={e => setFilter(e.target.value)} />}
        {!!assets.length && !visible.length && <p className="text-sm text-slate-600">검색 조건에 맞는 문서가 없습니다.</p>}
        {visible.map((asset) => (
          <div key={asset.id} className="grid min-w-0 gap-2 border border-slate-200 p-2 text-sm" style={{ borderRadius: 6 }}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-medium">{asset.file_name}</div>
                <div className="text-xs text-slate-600">
                  {formatAssetMode(asset.usage_mode)} · {Math.ceil(asset.file_size / 1024)} KB{documentStatus(asset)}
                </div>
              </div>
              <button className="button shrink-0 text-xs" disabled={busy}
                onClick={() => setViewer({ initial: asset })}>
                <Pencil size={14} /> {canManage ? "수정 · 이력" : "원문 보기"}
              </button>
            </div>
            <LabelBadges item={asset} />
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>등록일 {documentDate(asset.document_meta?.registered_at ?? asset.created_at)}</span>
              <span>수정일 {documentDate(asset.document_meta?.modified_at)}</span>
            </div>
            {canManage && asset.usage_mode !== "system_prompt" && <div className="flex flex-wrap gap-2">
              <select
                className="select-input select-input-sm w-full text-xs sm:w-44"
                value={asset.usage_mode}
                onChange={(event) => { const mode = event.target.value as AssetUsageMode; void mutate(() => onChangeAssetMode(asset.id, mode)); }}
                disabled={busy}
              >
                <option value="rag">RAG 검색 문서</option>
                <option value="prompt_context">프롬프트 포함</option>
              </select>
              <button
                className="button h-8 px-2 text-xs"
                disabled={busy}
                onClick={() => window.confirm("이 문서로 초안의 시스템 지시문을 교체할까요?") && void mutate(() => onPromoteAsset(asset.id))}
              >
                시스템 프롬프트로 사용
              </button>
              <button className="button text-xs text-rose-800" disabled={busy}
                onClick={() => window.confirm(asset.file_name + " 문서를 초안에서 삭제할까요? 문서 이력에서 복원할 수 있습니다.") && void mutate(() => onRemoveAsset(asset.id))}>
                <Trash2 size={14} /> 삭제
              </button>
            </div>}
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
