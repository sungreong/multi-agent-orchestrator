import { Archive, FileText, FlaskConical, Save, Send, Settings2, Wrench } from "lucide-react";
import { Bot, History, MessageSquareText, RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { AgentExampleQuestionsPanel } from "./AgentExampleQuestionsPanel";
import { AgentIdentityFields } from "./AgentIdentityFields";
import { AgentIdentityStrip } from "./AgentIdentityStrip";
import { AgentDocumentsPanel } from "./AgentDocumentsPanel";
import { AgentReleaseHistory } from "./AgentReleaseHistory";
import { AgentSetupSummary, type AgentSetupItem } from "./AgentSetupSummary";
import { AgentStudioTestPanel } from "./AgentStudioTestPanel";
import { AgentToolsPanel } from "./AgentToolsPanel";
import { AgentVersionConfigPreview } from "./AgentVersionConfigPreview";
import { HelpLabel } from "./ContextHelp";
import { ModelPresetFields } from "./ModelPresetFields";
import type { AgentTestResult } from "./AgentTestResultPanel";
import type { AgentRegistrationMode } from "./AgentRegistrationMode";
import type { AgentTestRunLog } from "../hooks/useAgentStudioTestLogs";
import type { Agent, AgentVersion, PromptAsset, ToolSummary } from "../types/domain";
import { buildAgentVersionDiff } from "./admin/agentVersionDiff";
import {
  formatAgentStatus,
  formatVersionStatus,
  publishButtonTitle,
  versionMeta,
} from "../pages/agentBuilderUtils";

export type AssetUsageMode = "prompt_context" | "rag";
export type StudioDetailTab = "settings" | "documents" | "tools" | "test" | "history";
type SettingsSection = "identity" | "prompt" | "questions" | "model";

const studioDetailTabs = [
  { id: "settings", label: "설정", icon: Settings2 },
  { id: "documents", label: "문서", icon: FileText },
  { id: "tools", label: "Tools", icon: Wrench },
  { id: "test", label: "테스트", icon: FlaskConical },
  { id: "history", label: "이력", icon: History },
] as const;

const releaseHistoryStatuses = new Set(["published", "pending_review", "disabled", "rejected"]);

type Props = {
  selected: Agent | null;
  selectedVersion?: AgentVersion;
  activeDetailTab: StudioDetailTab;
  selectedHasPendingReview: boolean;
  selectedCanManageAssets: boolean;
  selectedCanRequestPublish: boolean;
  selectedCanCancelPublish: boolean;
  selectedCanCreateManagementDraft: boolean;
  selectedCanTest: boolean;
  selectedIsDraftView: boolean;
  selectedExampleQuestionCount: number;
  selectedSetupItems: AgentSetupItem[];
  draftVersionId?: string | null;
  publishNote: string;
  publishActionLabel: string;
  effectiveStudioMode: AgentRegistrationMode;
  name: string;
  description: string;
  prompt: string;
  exampleQuestions: string[];
  modelProvider: string;
  modelName: string;
  temperature: number;
  maxOutputTokens: number;
  hasManagedModelProfile: boolean;
  canSaveDraft: boolean;
  saveDraftTitle: string;
  selectedAssetList: PromptAsset[];
  tools: ToolSummary[];
  selectedToolIds: string[];
  requiredToolIds: string[];
  assetUsageMode: AssetUsageMode;
  textAssetTitle: string;
  textAssetContent: string;
  ragStatus: string;
  testInput: string;
  testResult: AgentTestResult | null;
  testError: string;
  testingAgent: boolean;
  creatingManagementDraft: boolean;
  selectedTestLogs: AgentTestRunLog[];
  activeTestLogId: string | null;
  onDetailTabChange: (tab: StudioDetailTab) => void;
  onOpenDraftVersion: () => void;
  onPublishNoteChange: (value: string) => void;
  onRequestPublish: () => Promise<void>;
  onCancelPublish: () => Promise<void>;
  onCreateManagementDraft: () => void;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onPromptChange: (value: string) => void;
  onExampleQuestionsChange: (questions: string[]) => void;
  onModelProviderChange: (value: string) => void;
  onModelNameChange: (value: string) => void;
  onTemperatureChange: (value: number) => void;
  onMaxTokensChange: (value: number) => void;
  onSaveDraft: () => Promise<void>;
  onRestoreDraftVersion: (version: AgentVersion) => Promise<void>;
  onAssetUsageModeChange: (mode: AssetUsageMode) => void;
  onFileUpload: (file: File) => Promise<void>;
  onRebuildRag: () => Promise<void>;
  onTextAssetTitleChange: (value: string) => void;
  onTextAssetContentChange: (value: string) => void;
  onAddTextAsset: () => Promise<void>;
  onRemoveAsset: (assetId: string) => Promise<void>;
  onChangeAssetMode: (assetId: string, mode: AssetUsageMode) => Promise<void>;
  onPromoteAsset: (assetId: string) => Promise<void>;
  onToolSelectionChange: (toolIds: string[]) => void;
  onSaveTools: () => Promise<void>;
  onRunToolTest: (input: string, toolIds: string[]) => Promise<AgentTestResult>;
  onTestInputChange: (value: string) => void;
  onRunTest: () => void;
  onSelectTestHistory: (log: AgentTestRunLog) => void;
  onClearTestHistory: () => void;
};

export function AgentStudioDetailPanel({
  selected,
  selectedVersion,
  activeDetailTab,
  selectedHasPendingReview,
  selectedCanManageAssets,
  selectedCanRequestPublish,
  selectedCanCancelPublish,
  selectedCanCreateManagementDraft,
  selectedCanTest,
  selectedIsDraftView,
  selectedExampleQuestionCount,
  selectedSetupItems,
  draftVersionId,
  publishNote,
  publishActionLabel,
  effectiveStudioMode,
  name,
  description,
  prompt,
  exampleQuestions,
  modelProvider,
  modelName,
  temperature,
  maxOutputTokens,
  hasManagedModelProfile,
  canSaveDraft,
  saveDraftTitle,
  selectedAssetList,
  tools,
  selectedToolIds,
  requiredToolIds,
  assetUsageMode,
  textAssetTitle,
  textAssetContent,
  ragStatus,
  testInput,
  testResult,
  testError,
  testingAgent,
  creatingManagementDraft,
  selectedTestLogs,
  activeTestLogId,
  onDetailTabChange,
  onOpenDraftVersion,
  onPublishNoteChange,
  onRequestPublish,
  onCancelPublish,
  onCreateManagementDraft,
  onNameChange,
  onDescriptionChange,
  onPromptChange,
  onExampleQuestionsChange,
  onModelProviderChange,
  onModelNameChange,
  onTemperatureChange,
  onMaxTokensChange,
  onSaveDraft,
  onRestoreDraftVersion,
  onAssetUsageModeChange,
  onFileUpload,
  onRebuildRag,
  onTextAssetTitleChange,
  onTextAssetContentChange,
  onAddTextAsset,
  onRemoveAsset,
  onChangeAssetMode,
  onPromoteAsset,
  onToolSelectionChange,
  onSaveTools,
  onRunToolTest,
  onTestInputChange,
  onRunTest,
  onSelectTestHistory,
  onClearTestHistory,
}: Props) {
  if (!selected) {
    return (
      <div className="flex min-h-72 items-center justify-center border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-sm text-slate-500" style={{ borderRadius: 8 }}>
        목록에서 에이전트를 선택하면 문서, 툴, 테스트 설정을 확인할 수 있습니다.
      </div>
    );
  }

  const releaseHistory = (
    <AgentReleaseHistory
      key={`release-${selected.id}-${selectedIsDraftView ? "draft" : "full"}`}
      agent={selected}
      currentVersionId={selected.current_published_version_id}
      draftVersionId={!selectedIsDraftView ? draftVersionId : null}
      defaultExpanded={!selectedIsDraftView}
      onOpenDraft={draftVersionId ? onOpenDraftVersion : undefined}
    />
  );
  const setupSummary = (
    <AgentSetupSummary
      key={`setup-${selected.id}-${selectedVersion?.id ?? "none"}-${selectedIsDraftView ? "draft" : "full"}`}
      title="초안 구성 요약"
      subtitle={selectedCanManageAssets ? "저장, 문서, 툴, 테스트 진행 상태를 한눈에 확인합니다." : "선택한 버전의 구성 상태입니다."}
      items={selectedSetupItems}
      collapsible={selectedIsDraftView}
      defaultExpanded={!selectedIsDraftView}
    />
  );
  const hasReleaseHistory =
    selected.versions.some((version) => releaseHistoryStatuses.has(version.lifecycle_status)) ||
    (!selectedIsDraftView && Boolean(draftVersionId));
  const versionHistory = [...selected.versions]
    .sort((left, right) => right.version_number - left.version_number);

  const detailHeader = (showIdentity: boolean) => (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h4 className="truncate font-semibold">{selected.name}</h4>
        <div className="mt-1 text-xs text-slate-500">
          {formatAgentStatus(selected.status)} · {formatVersionStatus(selectedVersion?.lifecycle_status ?? "")} · {versionMeta(selectedVersion)}
        </div>
        {showIdentity ? (
          <div className="mt-2">
            <AgentIdentityStrip
              agentId={selected.id}
              versionId={selectedVersion?.id}
              publishedVersionId={selected.current_published_version_id}
            />
          </div>
        ) : null}
      </div>
      {selectedHasPendingReview ? (
        <span className="border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-800" style={{ borderRadius: 999 }}>
          배포 검토 중
        </span>
      ) : null}
    </div>
  );

  const publishNoteField = selectedCanRequestPublish ? (
    <label className="grid gap-1 border border-slate-200 bg-slate-50/70 p-3" style={{ borderRadius: 8 }}>
      <span className="text-sm font-semibold text-slate-950">배포 메모</span>
      <span className="text-xs text-slate-500">이번 배포에서 바뀐 점을 남기면 이력에 커밋 메시지처럼 표시됩니다.</span>
      <textarea
        className="input min-h-16 resize-y bg-white"
        maxLength={500}
        placeholder="예: 내부 정책 문서 반영, 답변 기준 보강"
        value={publishNote}
        onChange={(event) => onPublishNoteChange(event.target.value)}
      />
    </label>
  ) : null;

  const detailTabs = (
    <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
      <div className="flex min-w-0 gap-2 overflow-x-auto">
        {studioDetailTabs.map((item) => {
          const Icon = item.icon;
          const isActive = activeDetailTab === item.id;
          return (
            <button
              key={item.id}
              className={`button h-9 shrink-0 ${isActive ? "button-primary" : ""}`}
              onClick={() => onDetailTabChange(item.id)}
            >
              <Icon size={15} /> {item.label}
            </button>
          );
        })}
      </div>
      <button
        className={`button h-9 shrink-0 ${selectedCanRequestPublish ? "button-primary" : ""}`}
        disabled={!selectedCanRequestPublish && !selectedCanCancelPublish}
        title={publishButtonTitle(selected, selectedIsDraftView, selectedHasPendingReview, selectedExampleQuestionCount > 0)}
        onClick={selectedCanCancelPublish ? onCancelPublish : onRequestPublish}
      >
        {selectedCanCancelPublish ? <Archive size={15} /> : <Send size={15} />} {publishActionLabel}
      </button>
    </div>
  );

  const detailContent = (
    <>
      {activeDetailTab === "settings" ? (
        <div className="grid gap-3">
          {!selectedIsDraftView ? (
            <AgentVersionConfigPreview
              agentId={selected.id}
              version={selectedVersion}
              canCreateManagementDraft={selectedCanCreateManagementDraft}
              creatingManagementDraft={creatingManagementDraft}
              hasDraftVersion={Boolean(draftVersionId)}
              onCreateManagementDraft={onCreateManagementDraft}
              onOpenDraftVersion={onOpenDraftVersion}
            />
          ) : null}
          <AgentStudioSettingsPanel
            canManage={selectedCanManageAssets}
            canSubmit={canSaveDraft}
            hasManagedModelProfile={hasManagedModelProfile}
            mode={effectiveStudioMode}
            saveTitle={saveDraftTitle}
            name={name}
            description={description}
            prompt={prompt}
            questions={selectedCanManageAssets ? exampleQuestions : selectedVersion?.example_questions ?? []}
            modelProvider={modelProvider}
            modelName={modelName}
            temperature={temperature}
            maxOutputTokens={maxOutputTokens}
            onNameChange={onNameChange}
            onDescriptionChange={onDescriptionChange}
            onPromptChange={onPromptChange}
            onQuestionsChange={onExampleQuestionsChange}
            onModelProviderChange={onModelProviderChange}
            onModelNameChange={onModelNameChange}
            onTemperatureChange={onTemperatureChange}
            onMaxTokensChange={onMaxTokensChange}
            onSave={onSaveDraft}
          />
        </div>
      ) : null}

      {activeDetailTab === "documents" ? (
        <AgentDocumentsPanel
          agentId={selected.id}
          versionId={selectedVersion?.id}
          assets={selectedAssetList}
          canManage={selectedCanManageAssets}
          assetUsageMode={assetUsageMode}
          textAssetTitle={textAssetTitle}
          textAssetContent={textAssetContent}
          ragStatus={ragStatus}
          onAssetUsageModeChange={onAssetUsageModeChange}
          onFileUpload={onFileUpload}
          onRebuildRag={onRebuildRag}
          onTextAssetTitleChange={onTextAssetTitleChange}
          onTextAssetContentChange={onTextAssetContentChange}
          onAddTextAsset={onAddTextAsset}
          onRemoveAsset={onRemoveAsset}
          onChangeAssetMode={onChangeAssetMode}
          onPromoteAsset={onPromoteAsset}
        />
      ) : null}

      {activeDetailTab === "tools" ? (
        <AgentToolsPanel
          tools={tools}
          savedTools={selectedVersion?.tools ?? []}
          selectedToolIds={selectedToolIds}
          requiredToolIds={requiredToolIds}
          canManage={selectedCanManageAssets}
          canTest={selectedCanTest}
          onChange={onToolSelectionChange}
          onSave={onSaveTools}
          onRunTest={onRunToolTest}
        />
      ) : null}

      {activeDetailTab === "test" ? (
        <AgentStudioTestPanel
          input={testInput}
          result={testResult}
          error={testError}
          testing={testingAgent}
          canTest={selectedCanTest}
          provider={modelProvider}
          modelName={modelName}
          promptAssetCount={selectedAssetList.length}
          toolCount={selectedVersion?.tools.length ?? 0}
          history={selectedTestLogs}
          activeLogId={activeTestLogId}
          onInputChange={onTestInputChange}
          onRun={onRunTest}
          onSelectHistory={onSelectTestHistory}
          onClearHistory={onClearTestHistory}
        />
      ) : null}

      {activeDetailTab === "history" ? (
        <AgentVersionHistory
          key={`history-${selected.id}-${selectedVersion?.id ?? "none"}`}
          agent={selected}
          versions={versionHistory}
          currentVersionId={selectedVersion?.id}
          currentPublishedVersionId={selected.current_published_version_id}
          canRestore={selectedCanManageAssets}
          onRestore={onRestoreDraftVersion}
        />
      ) : null}
    </>
  );

  if (selectedIsDraftView) {
    return (
      <AgentStudioDetailLayout
        historyRail={
          <AgentHistoryRail
            agent={selected}
            versions={versionHistory}
            currentVersionId={selectedVersion?.id}
            currentPublishedVersionId={selected.current_published_version_id}
            canRestore={selectedCanManageAssets}
            onOpenHistory={() => onDetailTabChange("history")}
            onRestore={onRestoreDraftVersion}
          />
        }
      >
        <div className="border border-slate-200 bg-white p-4" style={{ borderRadius: 8 }}>
          <div className="mb-3">{detailHeader(false)}</div>
          <div className="mb-4">{detailTabs}</div>
          {detailContent}
          {publishNoteField ? <div className="mt-4">{publishNoteField}</div> : null}
          <div className="mt-4 grid gap-3">
            {setupSummary}
            <section className="grid gap-2 border border-slate-200 bg-slate-50/60 p-3" style={{ borderRadius: 8 }}>
              <div>
                <div className="text-sm font-semibold text-slate-950">ID 및 버전 정보</div>
                <div className="mt-1 text-xs text-slate-500">추적과 복사가 필요할 때 확인합니다.</div>
              </div>
              <AgentIdentityStrip
                agentId={selected.id}
                versionId={selectedVersion?.id}
                publishedVersionId={selected.current_published_version_id}
              />
            </section>
            {hasReleaseHistory ? releaseHistory : null}
          </div>
        </div>
      </AgentStudioDetailLayout>
    );
  }

  return (
    <AgentStudioDetailLayout
      historyRail={
        <AgentHistoryRail
          agent={selected}
          versions={versionHistory}
          currentVersionId={selectedVersion?.id}
          currentPublishedVersionId={selected.current_published_version_id}
          canRestore={selectedCanManageAssets}
          onOpenHistory={() => onDetailTabChange("history")}
          onRestore={onRestoreDraftVersion}
        />
      }
    >
      <div className="border border-slate-200 bg-white p-4" style={{ borderRadius: 8 }}>
        <div className="mb-4">{detailHeader(true)}</div>
        {hasReleaseHistory ? <div className="mb-4">{releaseHistory}</div> : null}
        <div className="mb-4">{setupSummary}</div>
        {publishNoteField ? <div className="mb-4">{publishNoteField}</div> : null}
        <div className="mb-4">{detailTabs}</div>
        {detailContent}
      </div>
    </AgentStudioDetailLayout>
  );
}

function AgentStudioDetailLayout({
  children,
  historyRail,
}: {
  children: ReactNode;
  historyRail: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_17rem] 2xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0">{children}</div>
      {historyRail}
    </div>
  );
}

function AgentHistoryRail({
  agent,
  versions,
  currentVersionId,
  currentPublishedVersionId,
  canRestore,
  onOpenHistory,
  onRestore,
}: {
  agent: Agent;
  versions: AgentVersion[];
  currentVersionId?: string;
  currentPublishedVersionId?: string | null;
  canRestore: boolean;
  onOpenHistory: () => void;
  onRestore: (version: AgentVersion) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(true);
  const [activeHistoryKind, setActiveHistoryKind] = useState<"save" | "release">("save");
  const [selectedRailVersionId, setSelectedRailVersionId] = useState(currentVersionId ?? versions[0]?.id ?? "");
  const saveVersions = versions.filter((version) => version.lifecycle_status === "draft" || version.lifecycle_status === "draft_snapshot");
  const releaseVersions = versions.filter((version) => releaseHistoryStatuses.has(version.lifecycle_status));
  const activeVersions = activeHistoryKind === "save" ? saveVersions : releaseVersions;
  const selectedRailVersion = activeVersions.find((version) => version.id === selectedRailVersionId) ?? activeVersions[0];
  const visibleVersions = activeVersions.slice(0, 10);

  return (
    <aside className="min-w-0 border border-slate-200 bg-slate-50/80 p-3 lg:sticky lg:top-0 lg:self-start" style={{ borderRadius: 8 }}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 font-semibold text-slate-950">
            <History size={15} /> 이력
          </div>
          <div className="mt-1 text-xs text-slate-500">탭별 최신순</div>
        </div>
        <div className="flex shrink-0 gap-1">
          <button className="button h-8 px-2 text-xs" type="button" onClick={() => setExpanded((value) => !value)}>
            {expanded ? "접기" : "펼치기"}
          </button>
          <button className="button h-8 px-2 text-xs" type="button" onClick={onOpenHistory}>
            자세히
          </button>
        </div>
      </div>

      {expanded ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-1 border border-slate-200 bg-white p-1" style={{ borderRadius: 8 }} role="tablist" aria-label="이력 종류">
            <HistoryKindTab
              active={activeHistoryKind === "save"}
              count={saveVersions.length}
              label="저장"
              onClick={() => {
                setActiveHistoryKind("save");
                setSelectedRailVersionId(saveVersions[0]?.id ?? "");
              }}
            />
            <HistoryKindTab
              active={activeHistoryKind === "release"}
              count={releaseVersions.length}
              label="배포"
              onClick={() => {
                setActiveHistoryKind("release");
                setSelectedRailVersionId(releaseVersions[0]?.id ?? "");
              }}
            />
          </div>

          <div className="mt-3 grid max-h-[calc(100dvh-15rem)] gap-2 overflow-auto pr-1">
            {visibleVersions.length ? visibleVersions.map((version) => {
              const previousVersion = versions.find((item) => item.version_number < version.version_number);
              const diff = buildAgentVersionDiff(agent, version, previousVersion);
              const isSelected = version.id === selectedRailVersion?.id;
              return (
                <div
                  key={version.id}
                  className={`grid gap-1 border bg-white text-xs ${
                    isSelected ? "border-slate-900" : "border-slate-200 hover:border-slate-300"
                  }`}
                  style={{ borderRadius: 6 }}
                >
                  <button
                    className="grid gap-1 p-2 text-left"
                    type="button"
                    onClick={() => setSelectedRailVersionId(version.id)}
                  >
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-900">{historyEntryTitle(version, versions)}</span>
                      {versionBadges(version, currentVersionId, currentPublishedVersionId).slice(0, 2).map((badge) => (
                        <span key={badge} className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600" style={{ borderRadius: 999 }}>
                          {badge}
                        </span>
                      ))}
                    </span>
                    <span className="text-slate-500">{formatDraftSavedAt(version)}</span>
                    <span className="line-clamp-2 text-slate-600">{draftDiffSummary(diff, previousVersion)}</span>
                  </button>
                  {isSelected ? (
                    <div className="mx-2 mb-2 grid gap-2 border-t border-slate-100 pt-2">
                      {diff.files.length ? (
                        <div className="grid gap-1">
                          {diff.files.slice(0, 3).map((file) => (
                            <div key={file.path} className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="truncate text-slate-700">{file.label}</span>
                              <span className="shrink-0 text-slate-500">+{file.additions} -{file.deletions}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      <button
                        className="button h-8 justify-center px-2 text-xs"
                        type="button"
                        disabled={!canRestore || version.lifecycle_status === "draft"}
                        title={
                          version.lifecycle_status === "draft"
                            ? "이미 현재 초안입니다."
                            : "선택한 이력을 새 초안 버전으로 다시 반영합니다."
                        }
                        onClick={() => onRestore(version)}
                      >
                        <RotateCcw size={12} /> 새 초안 버전으로 재반영
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            }) : (
              <div className="border border-dashed border-slate-300 bg-white p-3 text-xs text-slate-500" style={{ borderRadius: 6 }}>
                {activeHistoryKind === "save" ? "아직 저장 이력이 없습니다." : "아직 배포 이력이 없습니다."}
              </div>
            )}
          </div>
        </>
      ) : null}
    </aside>
  );
}

function HistoryKindTab({
  active,
  count,
  label,
  onClick,
}: {
  active: boolean;
  count: number;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`flex h-9 items-center justify-center gap-2 px-2 text-xs font-semibold ${
        active ? "bg-slate-950 text-white" : "text-slate-600 hover:bg-slate-50"
      }`}
      style={{ borderRadius: 6 }}
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
    >
      <span>{label}</span>
      <span className={`tabular-nums ${active ? "text-slate-200" : "text-slate-400"}`}>{count}</span>
    </button>
  );
}

function AgentVersionHistory({
  agent,
  versions,
  currentVersionId,
  currentPublishedVersionId,
  canRestore,
  onRestore,
}: {
  agent: Agent;
  versions: AgentVersion[];
  currentVersionId?: string;
  currentPublishedVersionId?: string | null;
  canRestore: boolean;
  onRestore: (version: AgentVersion) => Promise<void>;
}) {
  const [selectedHistoryVersionId, setSelectedHistoryVersionId] = useState(currentVersionId ?? versions[0]?.id ?? "");
  const selectedHistoryVersion = versions.find((version) => version.id === selectedHistoryVersionId) ?? versions[0];
  const previousVersion = selectedHistoryVersion
    ? versions.find((version) => version.version_number < selectedHistoryVersion.version_number)
    : undefined;
  const diff = selectedHistoryVersion
    ? buildAgentVersionDiff(agent, selectedHistoryVersion, previousVersion)
    : null;
  if (!versions.length) return null;

  return (
    <section className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-2">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 font-semibold text-slate-950">
              <History size={16} /> 변경 상세
            </div>
            <div className="mt-1 text-xs text-slate-500">
              선택한 버전이 직전 버전과 어떻게 달라졌는지 확인합니다.
            </div>
          </div>
          {selectedHistoryVersion ? (
            <button
              className="button h-8 px-2 text-xs"
              type="button"
              disabled={!canRestore || selectedHistoryVersion.lifecycle_status === "draft"}
              title={
                selectedHistoryVersion.lifecycle_status === "draft"
                  ? "이미 현재 초안입니다."
                  : "선택한 버전을 현재 초안으로 복원합니다."
              }
              onClick={() => onRestore(selectedHistoryVersion)}
            >
              <RotateCcw size={13} /> 이 버전으로 복원
            </button>
          ) : null}
        </div>
        {selectedHistoryVersion && diff ? (
          <div className="mt-3 grid gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold text-slate-950">v{selectedHistoryVersion.version_number}</span>
              {versionBadges(selectedHistoryVersion, currentVersionId, currentPublishedVersionId).map((badge) => (
                <span key={badge} className="border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-600" style={{ borderRadius: 999 }}>
                  {badge}
                </span>
              ))}
              <span className="text-xs text-slate-500">{formatDraftSavedAt(selectedHistoryVersion)}</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <DiffMetric label="변경 파일" value={`${diff.files.length}`} />
              <DiffMetric label="추가" value={`+${diff.additions}`} />
              <DiffMetric label="삭제" value={`-${diff.deletions}`} />
            </div>
            <div className="grid gap-2">
              {diff.files.length ? diff.files.map((file) => (
                <div key={file.path} className="grid gap-2 border border-slate-200 bg-slate-50/70 p-2" style={{ borderRadius: 6 }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">{file.label}</span>
                    <span className="text-xs text-slate-500">+{file.additions} -{file.deletions}</span>
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    <VersionTextPreview title="이전" text={file.oldText} />
                    <VersionTextPreview title="선택 버전" text={file.newText} />
                  </div>
                </div>
              )) : (
                <div className="border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-500" style={{ borderRadius: 6 }}>
                  직전 버전과 비교할 변경 내용이 없습니다.
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>

      <aside className="min-w-0 border border-slate-200 bg-slate-50/70 p-3" style={{ borderRadius: 8 }}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="font-semibold text-slate-950">버전 이력</div>
          <span className="text-xs text-slate-500">{versions.length}개</span>
        </div>
        <div className="grid max-h-[32rem] gap-2 overflow-auto pr-1">
          {versions.map((version) => {
            const isSelected = version.id === selectedHistoryVersion?.id;
            const localPrevious = versions.find((item) => item.version_number < version.version_number);
            const localDiff = buildAgentVersionDiff(agent, version, localPrevious);
            return (
              <button
                key={version.id}
                type="button"
                className={`grid gap-1 border p-2 text-left text-xs ${
                  isSelected ? "border-slate-900 bg-white" : "border-slate-200 bg-white hover:border-slate-300"
                }`}
                style={{ borderRadius: 6 }}
                onClick={() => setSelectedHistoryVersionId(version.id)}
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-semibold text-slate-900">v{version.version_number}</span>
                  {versionBadges(version, currentVersionId, currentPublishedVersionId).map((badge) => (
                    <span key={badge} className="border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600" style={{ borderRadius: 999 }}>
                      {badge}
                    </span>
                  ))}
                </span>
                <span className="text-slate-500">{formatDraftSavedAt(version)}</span>
                <span className="truncate text-slate-600">{draftDiffSummary(localDiff, localPrevious)}</span>
              </button>
            );
          })}
        </div>
      </aside>
    </section>
  );
}

export function AgentStudioSettingsPanel({
  canManage,
  canSubmit,
  hasManagedModelProfile,
  mode,
  saveTitle,
  name,
  description,
  prompt,
  questions,
  modelProvider,
  modelName,
  temperature,
  maxOutputTokens,
  onNameChange,
  onDescriptionChange,
  onPromptChange,
  onQuestionsChange,
  onModelProviderChange,
  onModelNameChange,
  onTemperatureChange,
  onMaxTokensChange,
  onSave,
}: {
  canManage: boolean;
  canSubmit: boolean;
  hasManagedModelProfile: boolean;
  mode: AgentRegistrationMode;
  saveTitle: string;
  name: string;
  description: string;
  prompt: string;
  questions: string[];
  modelProvider: string;
  modelName: string;
  temperature: number;
  maxOutputTokens: number;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onPromptChange: (value: string) => void;
  onQuestionsChange: (questions: string[]) => void;
  onModelProviderChange: (value: string) => void;
  onModelNameChange: (value: string) => void;
  onTemperatureChange: (value: number) => void;
  onMaxTokensChange: (value: number) => void;
  onSave: () => Promise<void>;
}) {
  const [activeSection, setActiveSection] = useState<SettingsSection>("identity");
  const promptLabel = mode === "developer" ? "시스템 프롬프트" : "에이전트 지시문";
  const questionCount = questions.filter((question) => question.trim()).length;
  const sections = [
    { id: "identity" as const, label: "기본", description: "이름과 설명", icon: Settings2 },
    { id: "prompt" as const, label: "지시문", description: promptLabel, icon: FileText },
    { id: "questions" as const, label: "대표 질문", description: `${questionCount}/3개`, icon: MessageSquareText },
    { id: "model" as const, label: "모델", description: modelName || "모델 미선택", icon: Bot },
  ];
  const activeSectionMeta = sections.find((section) => section.id === activeSection) ?? sections[0];

  return (
    <div className="grid gap-3">
      {!canManage ? (
        <div className="border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-500" style={{ borderRadius: 6 }}>
          선택한 버전은 보기 전용입니다. 초안 항목에서만 기본 정보를 수정할 수 있습니다.
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav className="flex min-w-0 gap-2 overflow-x-auto lg:flex-col lg:overflow-visible" aria-label="설정 세부 섹션">
          {sections.map((section) => {
            const Icon = section.icon;
            const isActive = activeSection === section.id;
            return (
              <button
                key={section.id}
                className={`flex min-w-36 shrink-0 items-center gap-2 border px-3 py-2 text-left text-sm lg:min-w-0 ${
                  isActive ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
                style={{ borderRadius: 8 }}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveSection(section.id)}
              >
                <Icon size={15} className="shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{section.label}</span>
                  <span className={`block truncate text-xs ${isActive ? "text-slate-200" : "text-slate-500"}`}>{section.description}</span>
                </span>
              </button>
            );
          })}
        </nav>
        <div className="min-w-0">
          <div className="mb-3 border-b border-slate-200 pb-2">
            <h5 className="font-semibold text-slate-950">{activeSectionMeta.label}</h5>
            <p className="mt-1 text-xs text-slate-500">{activeSectionMeta.description}</p>
          </div>
          {activeSection === "identity" ? (
            <AgentIdentityFields
              name={name}
              description={description}
              disabled={!canManage}
              onNameChange={onNameChange}
              onDescriptionChange={onDescriptionChange}
            />
          ) : null}
          {activeSection === "prompt" ? (
            <label>
              <HelpLabel label={promptLabel} guideKey="studio.agent.prompt" />
              <textarea
                className="input mt-1 min-h-72"
                disabled={!canManage}
                placeholder="역할, 참고해야 할 자료, 답변 방식, 모를 때의 행동을 적어주세요."
                value={prompt}
                onChange={(event) => onPromptChange(event.target.value)}
              />
            </label>
          ) : null}
          {activeSection === "questions" ? (
            <AgentExampleQuestionsPanel questions={questions} disabled={!canManage} compact onChange={onQuestionsChange} />
          ) : null}
          {activeSection === "model" ? (
            <ModelPresetFields
              provider={modelProvider}
              modelName={modelName}
              temperature={temperature}
              maxTokens={maxOutputTokens}
              disabled={!canManage || !hasManagedModelProfile}
              registeredOnly
              onProviderChange={onModelProviderChange}
              onModelNameChange={onModelNameChange}
              onTemperatureChange={onTemperatureChange}
              onMaxTokensChange={onMaxTokensChange}
            />
          ) : null}
        </div>
      </div>
      <div className="flex justify-end border-t border-slate-200 pt-3">
        <button
          className="button button-primary"
          disabled={!canManage || !canSubmit}
          title={saveTitle}
          onClick={onSave}
        >
          <Save size={16} /> 초안 저장
        </button>
      </div>
    </div>
  );
}

function formatDraftSavedAt(version: AgentVersion) {
  const savedAt = version.runtime_config_json?.draft_saved_at;
  const raw = typeof savedAt === "string" && savedAt ? savedAt : version.updated_at ?? version.created_at;
  if (!raw) return "시간 정보 없음";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function versionBadges(
  version: AgentVersion,
  currentVersionId?: string,
  currentPublishedVersionId?: string | null,
) {
  const badges = [formatVersionStatus(version.lifecycle_status)];
  if (version.id === currentVersionId || version.lifecycle_status === "draft") badges.unshift("현재 초안");
  if (currentPublishedVersionId && version.id === currentPublishedVersionId) badges.unshift("현재 배포");
  return Array.from(new Set(badges));
}

function historyEntryTitle(version: AgentVersion, versions: AgentVersion[]) {
  if (version.lifecycle_status === "draft" || version.lifecycle_status === "draft_snapshot") {
    const saveVersions = [...versions]
      .filter((item) => item.lifecycle_status === "draft" || item.lifecycle_status === "draft_snapshot")
      .sort((left, right) => left.version_number - right.version_number);
    const saveIndex = saveVersions.findIndex((item) => item.id === version.id);
    return `저장 #${saveIndex + 1} · v${version.version_number}`;
  }
  if (releaseHistoryStatuses.has(version.lifecycle_status)) {
    const releaseVersions = [...versions]
      .filter((item) => releaseHistoryStatuses.has(item.lifecycle_status))
      .sort((left, right) => left.version_number - right.version_number);
    const releaseIndex = releaseVersions.findIndex((item) => item.id === version.id);
    return `배포 #${releaseIndex + 1} · v${version.version_number}`;
  }
  return `v${version.version_number}`;
}

function draftDiffSummary(
  diff: ReturnType<typeof buildAgentVersionDiff>,
  previousVersion?: AgentVersion,
) {
  if (!previousVersion) return "첫 저장 지점";
  if (!diff.files.length) return "변경 없음";
  const labels = diff.files.slice(0, 3).map((file) => file.label).join(", ");
  const extraCount = diff.files.length > 3 ? ` 외 ${diff.files.length - 3}개` : "";
  return `${labels}${extraCount} 변경 · +${diff.additions} -${diff.deletions}`;
}

function DiffMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-slate-200 bg-slate-50 p-2" style={{ borderRadius: 6 }}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 font-semibold text-slate-900">{value}</div>
    </div>
  );
}

function VersionTextPreview({ title, text }: { title: string; text: string }) {
  return (
    <div className="min-w-0 border border-slate-200 bg-white p-2" style={{ borderRadius: 6 }}>
      <div className="mb-1 text-xs font-semibold text-slate-500">{title}</div>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-xs leading-5 text-slate-700">
        {text || "내용 없음"}
      </pre>
    </div>
  );
}
