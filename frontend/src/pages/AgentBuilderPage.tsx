import { DocumentReleaseReview } from "../components/DocumentReleaseReview";
import { savedMode, type SearchMode } from "../components/DocumentSearchMode";
import { MIN_PROMPT, readCreation, storeCreation } from "./studioCreation";
import { StudioSections } from "../components/StudioSections";
import { Archive, ArrowLeft, CopyPlus, FilePlus2, Search, Send, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { StudioReleases } from "../components/StudioReleases";
import { apiFetch } from "../api/client";
import {
  assignAgentTools,
  cloneAgent,
  createAgentDraftFromVersion,
  deleteAgent,
  listModelProfileOptions,
  listMineAgents,
  listTools,
  restoreAgentDraftFromVersion,
  updateAgentDraft,
} from "../api/endpoints";
import { AgentExampleQuestionsPanel } from "../components/AgentExampleQuestionsPanel";
import { AgentCloneModal } from "../components/AgentCloneModal";
import { AgentModeToggle, AgentSetupGuide, type AgentRegistrationMode } from "../components/AgentRegistrationMode";
import { AGENT_STARTER_TEMPLATES, type AgentStarterTemplate } from "../components/AgentStarterTemplates";
import { AgentStudioCreatePanel } from "../components/AgentStudioCreatePanel";
import { AgentStudioDetailPanel, type AssetUsageMode, type StudioDetailTab } from "../components/AgentStudioDetailPanel";
import { DevelopmentRequest } from "../components/DevelopmentRequest";
import { AgentStudioDetailModal } from "../components/AgentStudioDetailModal";
import { AgentList, ReviewList } from "../components/AgentStudioLists";
import { AgentStudioActionsMenu, type StudioMenuAction } from "../components/AgentStudioActionsMenu";
import { useStudioAgentTest } from "../hooks/useStudioAgentTest";
import { useStudioDocuments } from "../hooks/useStudioDocuments";
import { defaultCloneName, documentToolOrder, hasDraftFormChanges, normalizeExampleQuestions } from "./agentDraftForm";
import { useAuthStore } from "../stores/authStore";
import { useToastStore } from "../stores/toastStore";
import type { Agent, AgentVersion, ModelProfileOption } from "../types/domain";
import { formatAgentStatus, formatVersionStatus, getDraftVersion, getLatestVersion, getPublishedVersion, isInactiveAgent, publishButtonTitle, versionMeta } from "./agentBuilderUtils";
import { buildNewAgentSetupItems, buildSelectedAgentSetupItems } from "./agentSetupItems";

type StudioSection = "new" | "drafts" | "review" | "published" | "inactive";
type AgentBuilderPageProps = {
  focusDraftAgentId?: string | null;
  focusDraftToken?: number;
  focusDraftDetailTab?: StudioDetailTab;
};

type ListSection = Exclude<StudioSection, "new">;

const REQUIRED_DOCUMENT_TOOL_TYPES = new Set(["rag", "grep"]);
const defaultStarterTemplate = AGENT_STARTER_TEMPLATES[0];

export function AgentBuilderPage({ focusDraftAgentId = null, focusDraftToken = 0, focusDraftDetailTab = "settings" }: AgentBuilderPageProps) {
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const showToast = useToastStore((state) => state.show);
  const { data = [] } = useQuery({ queryKey: ["mine-agents"], queryFn: listMineAgents });
  const { data: tools = [] } = useQuery({ queryKey: ["tools"], queryFn: listTools });
  const { data: modelProfiles = [] } = useQuery({
    queryKey: ["model-profile-options", "chat"],
    queryFn: () => listModelProfileOptions("chat"),
  });
  const [activeSection, setActiveSection] = useState<StudioSection>("drafts");
  const [activeDetailTab, setActiveDetailTab] = useState<StudioDetailTab>("documents");
  const [studioMode, setStudioMode] = useState<AgentRegistrationMode>("user");
  const [selectedStarterTemplateId, setSelectedStarterTemplateId] = useState<string | null>(defaultStarterTemplate.id);
  const [name, setName] = useState(defaultStarterTemplate.name);
  const [description, setDescription] = useState(defaultStarterTemplate.shortDescription);
  const [prompt, setPrompt] = useState(defaultStarterTemplate.prompt);
  const [exampleQuestions, setExampleQuestions] = useState(defaultStarterTemplate.exampleQuestions);
  const [modelProvider, setModelProvider] = useState("fake");
  const [modelName, setModelName] = useState("fake-deterministic");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [searchMode, setSearchMode] = useState<SearchMode>("auto");
  const [temperature, setTemperature] = useState(0.2);
  const [maxOutputTokens, setMaxOutputTokens] = useState(800);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [testInput, setTestInput] = useState(defaultStarterTemplate.testInput);
  const [publishNote, setPublishNote] = useState("");
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>([]);
  const creation = { selectedStarterTemplateId, name, description, prompt, exampleQuestions, testInput,
    selectedToolIds, modelName, modelProvider, searchMode, temperature, maxOutputTokens };
  const [paused, setPaused] = useState(() => readCreation(user?.id));
  const [storageFailed, setStorageFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (activeSection !== "new") return;
    setStorageFailed(!storeCreation(user?.id, creation));
  }, [activeSection, user?.id, name, description, prompt, exampleQuestions, testInput,
    selectedToolIds, modelName, modelProvider, searchMode, temperature, maxOutputTokens, selectedStarterTemplateId]);

  function clearCreation() {
    setPaused(null);
    storeCreation(user?.id, null);
  }
  const handledFocus = useRef<number | null>(null);
  const [agentSearchQuery, setAgentSearchQuery] = useState("");
  const [assetUsageMode, setAssetUsageMode] = useState<AssetUsageMode>("rag");
  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [cloneName, setCloneName] = useState("");
  const [cloneIncludeDocuments, setCloneIncludeDocuments] = useState(false);
  const [cloningAgent, setCloningAgent] = useState(false);
  const [creatingManagementDraft, setCreatingManagementDraft] = useState(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const selected = selectedAgentId ? data.find((agent) => agent.id === selectedAgentId) ?? null : null;
  const selectedDraftVersion = selected ? getDraftVersion(selected) : undefined;
  const selectedPublishedVersion = selected ? getPublishedVersion(selected) : undefined;
  const selectedExplicitVersion = selectedVersionId
    ? selected?.versions.find((version) => version.id === selectedVersionId)
    : null;
  const selectedVersion =
    selectedExplicitVersion ?? selectedDraftVersion ?? selectedPublishedVersion ?? selected?.versions[0];
  const selectedIsDraftView = selectedVersion?.lifecycle_status === "draft";
  const selectedHasPendingReview = Boolean(
    selected?.versions.some((version) => version.lifecycle_status === "pending_review"),
  );
  const selectedCanManageAssets = Boolean(selected && selectedIsDraftView);
  const normalizedExampleQuestions = normalizeExampleQuestions(exampleQuestions);
  const hasExampleQuestions = normalizedExampleQuestions.length > 0;
  const selectedExampleQuestionCount = selectedCanManageAssets
    ? normalizedExampleQuestions.length
    : selectedVersion?.example_questions.length ?? 0;
  const selectedCanRequestPublish = Boolean(
    selected && selectedIsDraftView && !selectedHasPendingReview && selectedExampleQuestionCount > 0,
  );
  const selectedCanCancelPublish = Boolean(selected && selectedHasPendingReview);
  const selectedCanDelete = Boolean(selected && selected.status !== "published");
  const selectedCanTest = Boolean(selected && selectedVersion?.lifecycle_status !== "pending_review");
  const selectedCanClone = Boolean(selected && selectedVersion);
  const selectedCanCreateManagementDraft = Boolean(
    user?.role === "admin" && selected && selectedVersion && !selectedIsDraftView && !selectedDraftVersion,
  );
  const publishActionLabel = selectedHasPendingReview
    ? "배포 취소"
    : selected?.status === "published" && !selectedIsDraftView
      ? "배포 완료"
      : "배포 요청";
  const selectedAssetList = selectedVersion?.prompt_assets ?? [];
  const documentSearchTools = tools
    .filter((tool) => tool.status === "active" && REQUIRED_DOCUMENT_TOOL_TYPES.has(tool.tool_type))
    .sort((left, right) => documentToolOrder(left.tool_type) - documentToolOrder(right.tool_type));
  const hasRagAsset = selectedAssetList.some((asset) => asset.usage_mode === "rag");
  const shouldRequireDocumentSearchTools = Boolean(
    documentSearchTools.length &&
      selectedCanManageAssets &&
      hasRagAsset,
  );
  const requiredToolIds = shouldRequireDocumentSearchTools ? documentSearchTools.map((tool) => tool.id) : [];
  const requiredToolIdsKey = requiredToolIds.join(",");
  const {
    selectedTestLogs, activeTestLogId, testResult, testError, testingAgent,
    testAgent, runToolSelectionTest, selectTestLog, clearSelectedTestLogs, resetTest,
  } = useStudioAgentTest({
    userId: user?.id, selected, selectedVersion, selectedCanTest, testInput, setTestInput,
    toolIds: selectedCanManageAssets ? mergeRequiredToolIds(selectedToolIds) : undefined,
    modelProvider, modelName,
  });
  const {
    textAssetTitle, setTextAssetTitle, textAssetContent, setTextAssetContent, ragStatus,
    uploadAsset, removeAsset, addTextAsset, changeAssetMode, promoteAsset, rebuildRag,
  } = useStudioDocuments({
    selected, selectedCanManageAssets, assetUsageMode, mergeRequiredToolIds,
    setSelectedToolIds, setPrompt, setSelectedVersionId,
  });
  const managedModelProfile = modelProfiles.find((profile) => profile.is_active) ?? modelProfiles[0];
  const hasManagedModelProfile = Boolean(managedModelProfile);
  const hasBasicInfo = Boolean(name.trim() && description.trim());
  const hasPrompt = prompt.trim().length >= MIN_PROMPT;
  const hasModelConfig = Boolean(hasManagedModelProfile && modelProvider && modelName);
  const canSubmitAgentForm = hasBasicInfo && hasPrompt && hasModelConfig && hasExampleQuestions;
  const draftHasChanges = Boolean(
    selected &&
      selectedIsDraftView &&
      selectedDraftVersion &&
      hasDraftFormChanges(selected, selectedDraftVersion, {
        name,
        description,
        prompt,
        exampleQuestions: normalizedExampleQuestions,
        modelProvider,
        modelName,
        searchMode, temperature,
        maxOutputTokens,
        toolIds: mergeRequiredToolIds(selectedToolIds),
      }),
  );
  const canSaveDraft = canSubmitAgentForm && draftHasChanges;
  const saveDraftTitle = !canSubmitAgentForm
    ? "이름, 설명, 지시문, 대표 질문, 활성 모델을 확인하세요."
    : draftHasChanges
      ? "변경사항을 현재 초안으로 저장합니다."
      : "변경된 초안 값이 없습니다.";
  const selectedToolCount = selectedCanManageAssets
    ? mergeRequiredToolIds(selectedToolIds).length
    : selectedVersion?.tools.length ?? 0;
  const selectedSuccessfulTestCount = Math.max(
    selectedTestLogs.filter((log) => log.status === "success").length,
    testResult ? 1 : 0,
  );
  const newSetupItems = buildNewAgentSetupItems({
    selectedStarterTemplateId,
    name,
    description,
    prompt,
    modelProvider,
    modelName,
    hasBasicInfo,
    hasPrompt,
    hasModelConfig,
    selectedToolCount: selectedToolIds.length,
    exampleQuestionCount: normalizedExampleQuestions.length,
  });
  const selectedSetupItems = buildSelectedAgentSetupItems({
    name,
    modelName,
    hasBasicInfo,
    hasPrompt,
    hasModelConfig,
    assetCount: selectedAssetList.length,
    toolCount: selectedToolCount,
    successfulTestCount: selectedSuccessfulTestCount,
    exampleQuestionCount: selectedExampleQuestionCount,
    canTest: selectedCanTest,
    hasPendingReview: selectedHasPendingReview,
    canRequestPublish: selectedCanRequestPublish,
    agentStatus: selected?.status,
    lifecycleStatus: selectedVersion?.lifecycle_status,
  });
  const selectedDetailSubtitle =
    selected && selectedVersion
      ? activeDetailTab === "test" && selectedIsDraftView && studioMode === "user"
        ? `내 초안 v${selectedVersion.version_number} · 저장된 버전으로 테스트합니다.`
        : versionMeta(selectedVersion)
      : "Agent 상세";

  const normalizedAgentSearchQuery = agentSearchQuery.trim().toLowerCase();
  const allDraftAgents = data.filter((agent) => agent.status !== "archived" && getDraftVersion(agent));
  const allReviewItems = data.flatMap((agent) =>
    agent.versions
      .filter((version) => version.lifecycle_status === "pending_review")
      .map((version) => ({ agent, version })),
  );
  const allPublishedAgents = data.filter((agent) => agent.status === "published" && getPublishedVersion(agent));
  const allInactiveAgents = data.filter(
    (agent) => agent.status === "archived" || (isInactiveAgent(agent) && !getDraftVersion(agent)),
  );
  const draftAgents = allDraftAgents.filter(matchesAgentSearch);
  const reviewItems = allReviewItems.filter((item) => matchesAgentSearch(item.agent));
  const publishedAgents = allPublishedAgents.filter(matchesAgentSearch);
  const inactiveAgents = allInactiveAgents.filter(matchesAgentSearch);
  const sectionCounts: Record<ListSection, number> = {
    drafts: draftAgents.length,
    review: reviewItems.length,
    published: publishedAgents.length,
    inactive: inactiveAgents.length,
  };
  const isAuthoring = activeSection === "new";
  const hasAnyAgent = data.length > 0;
  const selectedMenuActions: StudioMenuAction[] = [
    {
      id: "publish",
      label: publishActionLabel,
      icon: selectedCanCancelPublish ? <Archive size={16} /> : <Send size={16} />,
      title: publishButtonTitle(selected, selectedIsDraftView, selectedHasPendingReview, selectedExampleQuestionCount > 0),
      disabled: !selectedCanRequestPublish && !selectedCanCancelPublish,
      onSelect: () => void (selectedCanCancelPublish ? cancelPublish() : requestPublish()),
    },
    {
      id: "clone",
      label: "복제",
      icon: <CopyPlus size={16} />,
      title: selectedCanClone ? "선택한 에이전트 구조를 새 초안으로 복제" : "복제할 에이전트를 선택하세요.",
      disabled: !selectedCanClone || cloningAgent,
      onSelect: openCloneModal,
    },
    {
      id: "delete",
      label: "삭제",
      icon: <Trash2 size={16} />,
      title: selected?.status === "published" ? "게시된 에이전트는 관리자 비활성화 후 삭제할 수 있습니다." : "삭제",
      disabled: !selectedCanDelete,
      onSelect: () => void deleteSelectedAgent(),
    },
  ];

  const resetSearch = normalizedAgentSearchQuery ? (
    <button className="button" onClick={() => setAgentSearchQuery("")}>검색 초기화</button>
  ) : null;

  function emptyTextFor(section: ListSection, base: string) {
    if (normalizedAgentSearchQuery) return `"${agentSearchQuery.trim()}"에 해당하는 에이전트가 없습니다.`;
    if (paused && !hasAnyAgent) return "작성 중인 내용을 이어서 완성하세요.";
    if (!hasAnyAgent) return "아직 만든 에이전트가 없습니다. 새 작성으로 첫 에이전트를 만들어 보세요.";
    if (section === "review") return "검토 중인 항목이 없습니다. 초안에서 배포를 요청하면 이곳에 표시됩니다.";
    if (section === "published") return "운영 중인 에이전트가 없습니다. 초안을 완성해 배포를 요청하세요.";
    return base;
  }

  useEffect(() => {
    if (isAuthoring) return;
    setSelectedToolIds(mergeRequiredToolIds(selectedVersion?.tools.map((tool) => tool.id) ?? []));
    if (!selected || !selectedVersion) return;
    setName(selected.name);
    setDescription(selected.short_description);
    setPrompt(selectedVersion.system_prompt);
    setExampleQuestions(selectedVersion.example_questions ?? []);
    setTestInput(selectedVersion.example_questions?.[0] ?? "");
    setModelProvider(selectedVersion.model_provider);
    setModelName(selectedVersion.model_name);
    setSearchMode(savedMode(selectedVersion.runtime_config_json?.search_mode));
    setTemperature(selectedVersion.temperature);
    setMaxOutputTokens(selectedVersion.max_output_tokens);
  }, [selected?.id, selectedVersion?.id]);

  useEffect(() => {
    if (!requiredToolIds.length) return;
    setSelectedToolIds((current) => mergeRequiredToolIds(current));
  }, [requiredToolIdsKey]);

  useEffect(() => {
    if (!managedModelProfile || selected || activeSection !== "new") return;
    if (paused && modelProfiles.some(p => p.model_name === paused.modelName && p.provider === paused.modelProvider)) return;
    applyManagedModelDefaults(managedModelProfile);
  }, [activeSection, managedModelProfile?.id, selected?.id]);

  useEffect(() => {
    if (!focusDraftAgentId || handledFocus.current === focusDraftToken) return;
    const focusedAgent = data.find((agent) => agent.id === focusDraftAgentId);
    const draft = focusedAgent ? getDraftVersion(focusedAgent) : undefined;
    if (!focusedAgent || !draft) return;
    handledFocus.current = focusDraftToken;
    if (isAuthoring) setPaused(creation);
    setSelectedAgentId(focusedAgent.id);
    setSelectedVersionId(draft.id);
    setDetailModalOpen(true);
    setActiveSection("drafts");
    setActiveDetailTab(focusDraftDetailTab);
    setAgentSearchQuery("");
    resetTest();
    setPublishNote("");
  }, [data, focusDraftAgentId, focusDraftToken, focusDraftDetailTab]);

  useEffect(() => {
    if (!detailModalOpen || !selectedIsDraftView) return;
    function saveOnShortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      void saveAgentDraft();
    }
    window.addEventListener("keydown", saveOnShortcut);
    return () => window.removeEventListener("keydown", saveOnShortcut);
  }, [
    canSaveDraft,
    canSubmitAgentForm,
    description,
    detailModalOpen,
    draftHasChanges,
    exampleQuestions,
    maxOutputTokens,
    modelName,
    modelProvider,
    name,
    normalizedExampleQuestions,
    prompt,
    selected?.id,
    selectedIsDraftView,
    selectedToolIds,
    searchMode, temperature,
  ]);

  function mergeRequiredToolIds(toolIds: string[]) {
    if (!requiredToolIds.length) return toolIds;
    const merged = [...toolIds];
    requiredToolIds.forEach((toolId) => {
      if (!merged.includes(toolId)) merged.push(toolId);
    });
    return merged;
  }

  function changeToolSelection(toolIds: string[]) {
    setSelectedToolIds(mergeRequiredToolIds(toolIds));
  }

  function changeAssetUsageMode(mode: AssetUsageMode) {
    setAssetUsageMode(mode);
  }

  function applyStarterTemplate(template: AgentStarterTemplate, fillOnly = false) {
    setSelectedStarterTemplateId(template.id);
    if (!fillOnly || !name.trim()) setName(template.name);
    if (!fillOnly || !description.trim()) setDescription(template.shortDescription);
    if (!fillOnly || !prompt.trim()) setPrompt(template.prompt);
    if (!fillOnly || !normalizedExampleQuestions.length) {
      setTestInput(template.testInput);
      setExampleQuestions(template.exampleQuestions);
    }
  }

  async function createAgent() {
    if (!canSubmitAgentForm || creating) return;
    setCreating(true);
    try {
      await submitCreation();
    } catch (error) {
      showToast({ kind: "warning", title: "초안을 저장하지 못했습니다.", message: error instanceof Error ? error.message : "입력 내용을 확인하고 다시 시도하세요." });
    } finally {
      setCreating(false);
    }
  }

  async function submitCreation() {
    const agent = await apiFetch<{ id: string }>("/api/agents", {
      method: "POST",
      body: JSON.stringify({
        name,
        short_description: description,
        long_description: description,
        system_prompt: prompt,
        model_provider: modelProvider,
        model_name: modelName, search_mode: searchMode,
        temperature,
        max_output_tokens: maxOutputTokens,
        tool_ids: mergeRequiredToolIds(selectedToolIds),
        example_questions: normalizedExampleQuestions,
      }),
    });
    clearCreation();
    setSelectedAgentId(agent.id);
    setSelectedVersionId(null);
    setDetailModalOpen(true);
    setActiveSection("drafts");
    setActiveDetailTab("test");
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    if (studioMode === "developer") showToast({ kind: "success", title: "초안 생성됨", message: "예시 질문을 확인하고 테스트를 실행하세요." });
  }

  async function saveAgentDraft() {
    if (!selected || !selectedIsDraftView) return;
    if (!canSubmitAgentForm) {
      showToast({
        kind: "warning",
        title: "초안 저장 불가",
        message: "이름, 설명, 지시문, 대표 질문, 활성 모델을 먼저 확인하세요.",
      });
      return;
    }
    if (!draftHasChanges) {
      showToast({
        kind: "info",
        title: "변경 없음",
        message: "저장할 변경점이 없어 새 버전을 만들지 않았습니다.",
      });
      return;
    }
    if (!canSaveDraft) return;
    const updated = await updateAgentDraft(selected.id, {
      name,
      short_description: description,
      long_description: description,
      system_prompt: prompt,
      model_provider: modelProvider,
      model_name: modelName, search_mode: searchMode,
      temperature,
      max_output_tokens: maxOutputTokens,
      tool_ids: mergeRequiredToolIds(selectedToolIds),
      example_questions: normalizedExampleQuestions,
    });
    const draft = getDraftVersion(updated);
    setSelectedVersionId(draft?.id ?? null);
    setActiveSection("drafts");
    setActiveDetailTab("settings");
    queryClient.setQueryData<Agent[]>(["mine-agents"], (current) =>
      current?.map((agent) => (agent.id === updated.id ? updated : agent)) ?? [updated],
    );
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({
      kind: "success",
      title: "초안 저장됨",
      message: draft
        ? `현재 초안 v${draft.version_number}로 저장했습니다.`
        : "현재 초안으로 저장했습니다.",
    });
  }

  async function restoreDraftVersion(version: AgentVersion) {
    if (!selected || !selectedCanManageAssets) return;
    const updated = await restoreAgentDraftFromVersion(selected.id, version.id);
    const draft = getDraftVersion(updated);
    setSelectedVersionId(draft?.id ?? null);
    setActiveSection("drafts");
    setActiveDetailTab("settings");
    queryClient.setQueryData<Agent[]>(["mine-agents"], (current) =>
      current?.map((agent) => (agent.id === updated.id ? updated : agent)) ?? [updated],
    );
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({
      kind: "success",
      title: "초안 복원됨",
      message: draft
        ? `v${version.version_number} 이력을 새 초안 v${draft.version_number}로 재반영했습니다.`
        : `v${version.version_number} 이력을 현재 초안으로 불러왔습니다.`,
    });
  }

  async function deleteSelectedAgent() {
    if (!selected || !selectedCanDelete) return;
    await deleteAgent(selected.id);
    setSelectedAgentId(null);
    setSelectedVersionId(null);
    setDetailModalOpen(false);
    resetTest();
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "에이전트 삭제됨" });
  }

  function startNewAgent() {
    setSelectedAgentId(null);
    setSelectedVersionId(null);
    setDetailModalOpen(false);
    setActiveSection("new");
    setSelectedStarterTemplateId(paused ? paused.selectedStarterTemplateId : defaultStarterTemplate.id);
    setName(paused?.name ?? defaultStarterTemplate.name);
    setDescription(paused?.description ?? defaultStarterTemplate.shortDescription);
    setPrompt(paused?.prompt ?? defaultStarterTemplate.prompt);
    setTestInput(paused?.testInput ?? defaultStarterTemplate.testInput);
    setExampleQuestions(paused?.exampleQuestions ?? defaultStarterTemplate.exampleQuestions);
    if (paused && (!modelProfiles.length || modelProfiles.some(p => p.provider === paused.modelProvider && p.model_name === paused.modelName))) {
      setModelProvider(paused.modelProvider);
      setModelName(paused.modelName);
      setTemperature(paused.temperature);
      setMaxOutputTokens(paused.maxOutputTokens);
    } else applyManagedModelDefaults(managedModelProfile);
    setSearchMode(savedMode(paused?.searchMode));
    setSelectedToolIds(paused?.selectedToolIds ?? []);
    resetTest();
    setPublishNote("");
    setActiveDetailTab("settings");
  }

  function selectAgent(agent: Agent, version: AgentVersion | undefined, section: StudioSection) {
    setSelectedAgentId(agent.id);
    setSelectedVersionId(version?.id ?? null);
    setDetailModalOpen(true);
    setActiveSection(section);
    setActiveDetailTab("settings");
    resetTest();
    setPublishNote("");
  }

  function openSelectedDraftVersion() {
    if (!selected || !selectedDraftVersion) return;
    selectAgent(selected, selectedDraftVersion, "drafts");
  }

  function openCloneModal() {
    if (!selected || !selectedVersion) return;
    setCloneName(defaultCloneName(selected.name));
    setCloneIncludeDocuments(false);
    setCloneModalOpen(true);
  }

  async function cloneSelectedAgent() {
    if (!selected || !selectedVersion || !cloneName.trim() || cloningAgent) return;
    setCloningAgent(true);
    try {
      const cloned = await cloneAgent(selected.id, {
        name: cloneName.trim(),
        source_version_id: selectedVersion.id,
        include_documents: cloneIncludeDocuments,
      });
      const draft = getDraftVersion(cloned) ?? cloned.versions[0];
      queryClient.setQueryData<Agent[]>(["mine-agents"], (current = []) => [
        cloned,
        ...current.filter((agent) => agent.id !== cloned.id),
      ]);
      setSelectedAgentId(cloned.id);
      setSelectedVersionId(draft?.id ?? null);
      setDetailModalOpen(true);
      setActiveSection("drafts");
      setActiveDetailTab(cloneIncludeDocuments ? "documents" : "settings");
      resetTest();
      setPublishNote("");
      setCloneModalOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
      showToast({
        kind: "success",
        title: "복제 초안 생성됨",
        message: cloneIncludeDocuments
          ? "문서와 RAG 인덱스까지 새 초안으로 복제했습니다."
          : "문서 없이 설정과 일반 툴만 복제했습니다.",
      });
    } finally {
      setCloningAgent(false);
    }
  }

  async function createManagementDraft() {
    if (!selected || !selectedVersion || !selectedCanCreateManagementDraft || creatingManagementDraft) return;
    setCreatingManagementDraft(true);
    try {
      const updated = await createAgentDraftFromVersion(selected.id, { source_version_id: selectedVersion.id });
      const draft = getDraftVersion(updated);
      setSelectedAgentId(updated.id);
      setSelectedVersionId(draft?.id ?? null);
      setDetailModalOpen(true);
      setActiveSection("drafts");
      setActiveDetailTab("settings");
      await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
      showToast({ kind: "success", title: "관리용 초안 생성됨", message: "운영 구성을 내 초안으로 복사했습니다." });
    } finally {
      setCreatingManagementDraft(false);
    }
  }

  function openSection(section: StudioSection) {
    if (section === "new") {
      startNewAgent();
      return;
    }
    if (isAuthoring) setPaused(creation);
    if (activeSection !== section) {
      setSelectedAgentId(null);
      setSelectedVersionId(null);
      setDetailModalOpen(false);
      resetTest();
      setPublishNote("");
      setActiveDetailTab("settings");
    }
    setActiveSection(section);
  }

  async function requestPublish() {
    if (!selectedCanRequestPublish) return;
    if (draftHasChanges && !canSubmitAgentForm) {
      showToast({ kind: "warning", title: "초안 설정을 먼저 확인하세요." });
      return;
    }
    if (draftHasChanges) {
      if (!canSaveDraft) return;
      await saveAgentDraft();
    }
    setReviewOpen(true);
  }

  async function submitPublish() {
    if (!selected || !selectedDraftVersion || !selectedCanRequestPublish || draftHasChanges) {
      throw new Error("초안을 저장하고 변경 내역을 다시 확인하세요.");
    }
    const publishRequest = await apiFetch<{ agent_version_id: string }>(`/api/agents/${selected.id}/publish-requests`, {
      method: "POST",
      body: JSON.stringify({ note: publishNote.trim(),
        expected_draft_id: selectedDraftVersion.id, expected_published_id: selected.current_published_version_id,
        documents: selectedAssetList.map(({ file_name, usage_mode, checksum, document_meta }) => ({
          file_name, usage_mode, checksum, expected_revision: document_meta?.modified_at ?? "",
        })),
      }),
    });
    setActiveSection("review");
    setSelectedVersionId(publishRequest.agent_version_id);
    setPublishNote("");
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    await queryClient.invalidateQueries({ queryKey: ["publish-requests"] });
    showToast({ kind: "success", title: "배포 요청됨", message: "관리자 검토 큐로 이동했습니다." });
  }

  async function cancelPublish() {
    if (!selected || !selectedCanCancelPublish) return;
    await apiFetch(`/api/agents/${selected.id}/publish-requests/pending`, { method: "DELETE" });
    const draft = getDraftVersion(selected);
    setActiveSection("drafts");
    setSelectedVersionId(draft?.id ?? null);
    setPublishNote("");
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    await queryClient.invalidateQueries({ queryKey: ["publish-requests"] });
    showToast({ kind: "success", title: "배포 요청 취소됨", message: "검토용 버전을 삭제하고 초안으로 되돌렸습니다." });
  }

  async function saveTools() {
    if (!selected || !selectedCanManageAssets) return;
    await assignAgentTools(selected.id, mergeRequiredToolIds(selectedToolIds));
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "툴 연결 저장됨" });
  }

  function matchesAgentSearch(agent: Agent) {
    if (!normalizedAgentSearchQuery) return true;
    return [agent.name, agent.short_description, agent.long_description, agent.status, agent.visibility].some(
      (value) => value.toLowerCase().includes(normalizedAgentSearchQuery),
    );
  }

  function applyManagedModelDefaults(profile?: ModelProfileOption) {
    setModelProvider(profile?.provider ?? "fake");
    setModelName(profile?.model_name ?? "fake-deterministic");
    setTemperature(profile?.temperature ?? 0.2);
    setMaxOutputTokens(profile?.max_output_tokens ?? 800);
  }

  return (
    <section className="grid gap-3">
      <div className="panel p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Agent Studio</h2>
            <div className="mt-1 text-xs text-slate-500">
              {isAuthoring ? (storageFailed ? "임시 저장이 차단되었습니다. 새로고침 전에 초안을 저장하세요." : "이 탭에 임시 저장됩니다. 새로고침 후 ‘이어서 작성’으로 복구할 수 있습니다.") : "직접 만든 초안을 테스트하고 배포를 요청하세요. 운영자 또는 관리자 승인 후 Hub에 공개됩니다."}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAuthoring && (
              <AgentModeToggle mode={studioMode} onChange={setStudioMode} />
            )}
            {!isAuthoring && paused && <button className="button" onClick={() => {
              if (window.confirm("임시 보관한 작성 내용을 지울까요?")) clearCreation();
            }}>임시 내용 삭제</button>}
            {!isAuthoring && selected ? <AgentStudioActionsMenu actions={selectedMenuActions} /> : null}
            {isAuthoring ? (
              <button className="button" disabled={creating} onClick={() => openSection("drafts")}>
                <ArrowLeft size={16} /> 목록으로
              </button>
            ) : (
              <button className="button button-primary" onClick={startNewAgent}>
                <FilePlus2 size={16} /> {paused ? "이어서 작성" : "새 작성"}
              </button>
            )}
          </div>
        </div>
        {!isAuthoring && (
          <>
            <StudioSections active={activeSection} counts={sectionCounts} onSelect={openSection} />
            <StudioReleases key={user?.id} agents={data} drafts={activeSection === "drafts" ? draftAgents : []}
              dirtyId={draftHasChanges ? selected?.id : undefined} />
          </>
        )}
        {isAuthoring ? (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-slate-600">작성 단계 안내</summary>
            <AgentSetupGuide mode={studioMode} isAdmin={user?.role === "admin"} />
          </details>
        ) : null}

        {activeSection === "new" ? (
          <AgentStudioCreatePanel
            mode={studioMode}
            selectedStarterTemplateId={selectedStarterTemplateId}
            hasManagedModelProfile={hasManagedModelProfile}
            setupItems={newSetupItems}
            creating={creating}
            canCreate={canSubmitAgentForm}
            name={name}
            description={description}
            prompt={prompt}
            exampleQuestions={exampleQuestions}
            modelProvider={modelProvider}
            modelName={modelName}
            searchMode={searchMode} onSearchMode={setSearchMode} temperature={temperature}
            maxOutputTokens={maxOutputTokens}
            tools={tools}
            selectedToolIds={selectedToolIds}
            requiredToolIds={requiredToolIds}
            onStarterSelect={applyStarterTemplate}
            onCreate={createAgent}
            onNameChange={setName}
            onDescriptionChange={setDescription}
            onPromptChange={setPrompt}
            onExampleQuestionsChange={setExampleQuestions}
            onModelProviderChange={setModelProvider}
            onModelNameChange={setModelName}
            onTemperatureChange={setTemperature}
            onMaxTokensChange={setMaxOutputTokens}
            onToolIdsChange={changeToolSelection}
          />
        ) : (
          <>
            <label className="search-field mt-3 block max-w-lg">
              <Search className="search-field-icon" size={16} />
              <input
                className="input search-field-input"
                placeholder="에이전트 이름, 설명 검색"
                value={agentSearchQuery}
                onChange={(event) => setAgentSearchQuery(event.target.value)}
              />
            </label>

            <div className="mt-4 min-w-0">
              {activeSection === "drafts" ? (
                <AgentList
                  agents={draftAgents}
                  selectedAgentId={selectedAgentId}
                  selectedVersionId={selectedVersionId}
                  emptyText={emptyTextFor("drafts", "작성 중인 초안이 없습니다. 새 작성으로 시작하세요.")}
                  emptyAction={resetSearch}
                  versionForAgent={getDraftVersion}
                  badge={(version) => formatVersionStatus(version?.lifecycle_status ?? "draft")}
                  onSelect={(agent, version) => selectAgent(agent, version, "drafts")}
                />
              ) : null}
              {activeSection === "review" ? (
                <ReviewList
                  items={reviewItems}
                  selectedAgentId={selectedAgentId}
                  selectedVersionId={selectedVersionId}
                  emptyText={emptyTextFor("review", "")}
                  emptyAction={resetSearch}
                  onSelect={(agent, version) => selectAgent(agent, version, "review")}
                />
              ) : null}
              {activeSection === "published" ? (
                <AgentList
                  agents={publishedAgents}
                  selectedAgentId={selectedAgentId}
                  selectedVersionId={selectedVersionId}
                  emptyText={emptyTextFor("published", "")}
                  emptyAction={resetSearch}
                  versionForAgent={getPublishedVersion}
                  badge={() => "운영 중"}
                  onSelect={(agent, version) => selectAgent(agent, version, "published")}
                />
              ) : null}
              {activeSection === "inactive" ? (
                <AgentList
                  agents={inactiveAgents}
                  selectedAgentId={selectedAgentId}
                  selectedVersionId={selectedVersionId}
                  emptyText={emptyTextFor("inactive", "비활성 에이전트가 없습니다.")}
                  emptyAction={resetSearch}
                  versionForAgent={getLatestVersion}
                  badge={(_, agent) => formatAgentStatus(agent.status)}
                  onSelect={(agent, version) => selectAgent(agent, version, "inactive")}
                />
              ) : null}
            </div>
            {selected ? (
              <AgentStudioDetailModal
                open={detailModalOpen}
                title={selected.name}
                subtitle={selectedDetailSubtitle}
                onClose={() => setDetailModalOpen(false)}
              >
                {selectedIsDraftView && selectedVersion && user && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <AgentModeToggle mode={studioMode} onChange={setStudioMode} />
                    <DevelopmentRequest key={selectedVersion.id} userId={user.id} name={selected.name}
                      version={selectedVersion} log={selectedTestLogs[0]} />
                  </div>
                )}
                <AgentStudioDetailPanel
                  selected={selected}
                  selectedVersion={selectedVersion}
                  activeDetailTab={activeDetailTab}
                  selectedHasPendingReview={selectedHasPendingReview}
                  selectedCanManageAssets={selectedCanManageAssets}
                  selectedCanRequestPublish={selectedCanRequestPublish}
                  selectedCanCancelPublish={selectedCanCancelPublish}
                  selectedCanCreateManagementDraft={selectedCanCreateManagementDraft}
                  selectedCanTest={selectedCanTest}
                  selectedIsDraftView={selectedIsDraftView}
                  selectedExampleQuestionCount={selectedExampleQuestionCount}
                  selectedSetupItems={selectedSetupItems}
                  draftVersionId={selectedDraftVersion?.id ?? null}
                  publishNote={publishNote}
                  publishActionLabel={publishActionLabel}
                  effectiveStudioMode={studioMode}
                  name={name}
                  description={description}
                  prompt={prompt}
                  exampleQuestions={exampleQuestions}
                  modelProvider={modelProvider}
                  modelName={modelName}
                  searchMode={searchMode} onSearchMode={setSearchMode} temperature={temperature}
                  maxOutputTokens={maxOutputTokens}
                  hasManagedModelProfile={hasManagedModelProfile}
                  canSaveDraft={canSaveDraft}
                  saveDraftTitle={saveDraftTitle}
                  selectedAssetList={selectedAssetList}
                  tools={tools}
                  selectedToolIds={selectedToolIds}
                  requiredToolIds={requiredToolIds}
                  assetUsageMode={assetUsageMode}
                  textAssetTitle={textAssetTitle}
                  textAssetContent={textAssetContent}
                  ragStatus={ragStatus}
                  testInput={testInput}
                  testResult={testResult}
                  testError={testError}
                  testingAgent={testingAgent}
                  creatingManagementDraft={creatingManagementDraft}
                  selectedTestLogs={selectedTestLogs}
                  activeTestLogId={activeTestLogId}
                  onDetailTabChange={setActiveDetailTab}
                  onOpenDraftVersion={openSelectedDraftVersion}
                  onPublishNoteChange={setPublishNote}
                  onRequestPublish={requestPublish}
                  onCancelPublish={cancelPublish}
                  onCreateManagementDraft={createManagementDraft}
                  onNameChange={setName}
                  onDescriptionChange={setDescription}
                  onPromptChange={setPrompt}
                  onExampleQuestionsChange={setExampleQuestions}
                  onModelProviderChange={setModelProvider}
                  onModelNameChange={setModelName}
                  onTemperatureChange={setTemperature}
                  onMaxTokensChange={setMaxOutputTokens}
                  onSaveDraft={saveAgentDraft}
                  onRestoreDraftVersion={restoreDraftVersion}
                  onAssetUsageModeChange={changeAssetUsageMode}
                  onFileUpload={uploadAsset}
                  onRebuildRag={rebuildRag}
                  onTextAssetTitleChange={setTextAssetTitle}
                  onTextAssetContentChange={setTextAssetContent}
                  onAddTextAsset={addTextAsset}
                  onRemoveAsset={removeAsset}
                  onChangeAssetMode={changeAssetMode}
                  onPromoteAsset={promoteAsset}
                  onToolSelectionChange={changeToolSelection}
                  onSaveTools={saveTools}
                  onRunToolTest={runToolSelectionTest}
                  onTestInputChange={setTestInput}
                  onRunTest={testAgent}
                  onSelectTestHistory={selectTestLog}
                  onClearTestHistory={clearSelectedTestLogs}
                />
              </AgentStudioDetailModal>
            ) : null}
          </>
        )}
        {reviewOpen && selected && selectedDraftVersion && (
          <DocumentReleaseReview agent={selected} lastTest={selectedTestLogs.find(log => log.result?.tested_documents)?.result?.tested_documents} name={name} draft={selectedDraftVersion} published={selected.current_published_version_id ? selectedPublishedVersion : undefined}
            dirty={draftHasChanges} note={publishNote} onNote={setPublishNote}
            onClose={() => setReviewOpen(false)} onConfirm={submitPublish} />
        )}
        {cloneModalOpen && selected && selectedVersion ? (
          <AgentCloneModal
            agent={selected}
            version={selectedVersion}
            name={cloneName}
            includeDocuments={cloneIncludeDocuments}
            cloning={cloningAgent}
            onNameChange={setCloneName}
            onIncludeDocumentsChange={setCloneIncludeDocuments}
            onClose={() => setCloneModalOpen(false)}
            onConfirm={cloneSelectedAgent}
          />
        ) : null}
      </div>
    </section>
  );
}
