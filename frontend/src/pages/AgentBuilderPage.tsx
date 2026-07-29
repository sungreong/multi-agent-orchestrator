import { Archive, CheckCircle2, Clock3, CopyPlus, FilePlus2, PencilLine, Search, Send, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { apiFetch } from "../api/client";
import {
  assignAgentTools,
  approvePublishRequest,
  cloneAgent,
  createAgentDraftFromVersion,
  createTextPromptAsset,
  deleteAgent,
  deletePromptAsset,
  listPublishRequests,
  listModelProfileOptions,
  listMineAgents,
  listTools,
  rebuildAgentRagIndex,
  restoreAgentDraftFromVersion,
  updateAgentDraft,
  updatePromptAssetMode,
  usePromptAssetAsSystemPrompt,
} from "../api/endpoints";
import { AgentExampleQuestionsPanel } from "../components/AgentExampleQuestionsPanel";
import { AgentCloneModal } from "../components/AgentCloneModal";
import { type AgentTestResult } from "../components/AgentTestResultPanel";
import { AgentModeToggle, AgentSetupGuide, type AgentRegistrationMode } from "../components/AgentRegistrationMode";
import { AGENT_STARTER_TEMPLATES, type AgentStarterTemplate } from "../components/AgentStarterTemplates";
import { AgentStudioCreatePanel } from "../components/AgentStudioCreatePanel";
import { AgentStudioDetailPanel, type AssetUsageMode, type StudioDetailTab } from "../components/AgentStudioDetailPanel";
import { AgentStudioDetailModal } from "../components/AgentStudioDetailModal";
import { AgentList, ReviewList } from "../components/AgentStudioLists";
import { createAgentTestLog, type AgentTestRunLog, useAgentStudioTestLogs } from "../hooks/useAgentStudioTestLogs";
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

const studioSections = [
  { id: "new", label: "새 작성", icon: FilePlus2 },
  { id: "drafts", label: "내 초안", icon: PencilLine },
  { id: "review", label: "배포 예정", icon: Clock3 },
  { id: "published", label: "운영 중", icon: CheckCircle2 },
  { id: "inactive", label: "비활성", icon: Archive },
] as const;

const REQUIRED_DOCUMENT_TOOL_TYPES = new Set(["rag", "grep"]);
const defaultStarterTemplate = AGENT_STARTER_TEMPLATES[0];

function normalizeExampleQuestions(questions: string[]) {
  const seen = new Set<string>();
  return questions
    .map((question) => question.trim())
    .filter((question) => {
      if (!question || seen.has(question)) return false;
      seen.add(question);
      return true;
    })
    .slice(0, 3);
}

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
  const { data: publishRequests = [] } = useQuery({
    queryKey: ["publish-requests"],
    queryFn: listPublishRequests,
    enabled: user?.role === "admin",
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
  const [temperature, setTemperature] = useState(0.2);
  const [maxOutputTokens, setMaxOutputTokens] = useState(800);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [testInput, setTestInput] = useState(defaultStarterTemplate.testInput);
  const [testResult, setTestResult] = useState<AgentTestResult | null>(null);
  const [testError, setTestError] = useState("");
  const [testingAgent, setTestingAgent] = useState(false);
  const [activeTestLogId, setActiveTestLogId] = useState<string | null>(null);
  const [publishNote, setPublishNote] = useState("");
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>([]);
  const [agentSearchQuery, setAgentSearchQuery] = useState("");
  const [assetUsageMode, setAssetUsageMode] = useState<AssetUsageMode>("rag");
  const [textAssetTitle, setTextAssetTitle] = useState("업무 지식.md");
  const [textAssetContent, setTextAssetContent] = useState("");
  const [ragStatus, setRagStatus] = useState("");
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
  const selectedPendingPublishRequest = publishRequests.find(
    (request) =>
      request.status === "pending" &&
      request.agent_id === selected?.id &&
      request.agent_version_id === selectedVersion?.id,
  );
  const selectedCanApprovePublish = Boolean(user?.role === "admin" && selectedPendingPublishRequest);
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
      (hasRagAsset || (activeDetailTab === "documents" && assetUsageMode === "rag")),
  );
  const requiredToolIds = shouldRequireDocumentSearchTools ? documentSearchTools.map((tool) => tool.id) : [];
  const requiredToolIdsKey = requiredToolIds.join(",");
  const { logMap: testLogMap, appendLog: appendTestLog, clearLogs: clearTestLogs } = useAgentStudioTestLogs(user?.id);
  const selectedTestLogs = selectedVersion?.id ? testLogMap[selectedVersion.id] ?? [] : [];
  const managedModelProfile = modelProfiles.find((profile) => profile.is_active) ?? modelProfiles[0];
  const hasManagedModelProfile = Boolean(managedModelProfile);
  const canUseDeveloperMode = user?.role === "admin";
  const effectiveStudioMode = canUseDeveloperMode ? studioMode : "user";
  const hasBasicInfo = Boolean(name.trim() && description.trim());
  const hasPrompt = prompt.trim().length >= 40;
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
        temperature,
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
      ? `${formatAgentStatus(selected.status)} · ${formatVersionStatus(selectedVersion.lifecycle_status)} · ${versionMeta(selectedVersion)}`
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
  const sectionCounts: Record<Exclude<StudioSection, "new">, number> = {
    drafts: draftAgents.length,
    review: reviewItems.length,
    published: publishedAgents.length,
    inactive: inactiveAgents.length,
  };

  useEffect(() => {
    setSelectedToolIds(mergeRequiredToolIds(selectedVersion?.tools.map((tool) => tool.id) ?? []));
    if (!selected || !selectedVersion) return;
    setName(selected.name);
    setDescription(selected.short_description);
    setPrompt(selectedVersion.system_prompt);
    setExampleQuestions(selectedVersion.example_questions ?? []);
    setModelProvider(selectedVersion.model_provider);
    setModelName(selectedVersion.model_name);
    setTemperature(selectedVersion.temperature);
    setMaxOutputTokens(selectedVersion.max_output_tokens);
  }, [selected?.id, selectedVersion?.id]);

  useEffect(() => {
    if (!requiredToolIds.length) return;
    setSelectedToolIds((current) => mergeRequiredToolIds(current));
  }, [requiredToolIdsKey]);

  useEffect(() => {
    if (!managedModelProfile || selected || activeSection !== "new") return;
    applyManagedModelDefaults(managedModelProfile);
  }, [activeSection, managedModelProfile?.id, selected?.id]);

  useEffect(() => {
    if (!focusDraftAgentId) return;
    const focusedAgent = data.find((agent) => agent.id === focusDraftAgentId);
    const draft = focusedAgent ? getDraftVersion(focusedAgent) : undefined;
    if (!focusedAgent || !draft) return;
    setSelectedAgentId(focusedAgent.id);
    setSelectedVersionId(draft.id);
    setDetailModalOpen(true);
    setActiveSection("drafts");
    setActiveDetailTab(focusDraftDetailTab);
    setAgentSearchQuery("");
    setTestResult(null);
    setTestError("");
    setActiveTestLogId(null);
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
    temperature,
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
    if (mode === "rag") {
      setSelectedToolIds((current) => mergeRequiredToolIds(current));
    }
  }

  function applyStarterTemplate(template: AgentStarterTemplate) {
    setSelectedStarterTemplateId(template.id);
    setName(template.name);
    setDescription(template.shortDescription);
    setPrompt(template.prompt);
    setTestInput(template.testInput);
    setExampleQuestions(template.exampleQuestions);
    const suggestedToolIds = findSuggestedToolIds(template);
    if (suggestedToolIds.length) {
      setSelectedToolIds((current) => mergeRequiredToolIds(Array.from(new Set([...current, ...suggestedToolIds]))));
    }
  }

  function findSuggestedToolIds(template: AgentStarterTemplate) {
    const keywords = template.toolKeywords.map((keyword) => keyword.toLowerCase());
    if (!keywords.length) return [];
    return tools
      .filter((tool) => tool.status === "active")
      .filter((tool) => {
        const haystack = `${tool.name} ${tool.description} ${tool.tool_type}`.toLowerCase();
        return keywords.some((keyword) => haystack.includes(keyword));
      })
      .map((tool) => tool.id)
      .slice(0, 3);
  }

  async function createAgent() {
    if (!canSubmitAgentForm) return;
    const agent = await apiFetch<{ id: string }>("/api/agents", {
      method: "POST",
      body: JSON.stringify({
        name,
        short_description: description,
        long_description: description,
        system_prompt: prompt,
        model_provider: modelProvider,
        model_name: modelName,
        temperature,
        max_output_tokens: maxOutputTokens,
        tool_ids: mergeRequiredToolIds(selectedToolIds),
        example_questions: normalizedExampleQuestions,
      }),
    });
    setSelectedAgentId(agent.id);
    setSelectedVersionId(null);
    setDetailModalOpen(true);
    setActiveSection("drafts");
    setActiveDetailTab("documents");
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "초안 생성됨", message: `Agent ID ${agent.id.slice(0, 8)} · 문서와 테스트를 이어서 설정하세요.` });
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
      model_name: modelName,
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
    setTestResult(null);
    setTestError("");
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "에이전트 삭제됨" });
  }

  function startNewAgent() {
    setSelectedAgentId(null);
    setSelectedVersionId(null);
    setDetailModalOpen(false);
    setActiveSection("new");
    setSelectedStarterTemplateId(defaultStarterTemplate.id);
    setName(defaultStarterTemplate.name);
    setDescription(defaultStarterTemplate.shortDescription);
    setPrompt(defaultStarterTemplate.prompt);
    setTestInput(defaultStarterTemplate.testInput);
    setExampleQuestions(defaultStarterTemplate.exampleQuestions);
    applyManagedModelDefaults(managedModelProfile);
    setSelectedToolIds([]);
    setTestResult(null);
    setTestError("");
    setActiveTestLogId(null);
    setPublishNote("");
    setActiveDetailTab("settings");
  }

  function selectAgent(agent: Agent, version: AgentVersion | undefined, section: StudioSection) {
    setSelectedAgentId(agent.id);
    setSelectedVersionId(version?.id ?? null);
    setDetailModalOpen(true);
    setActiveSection(section);
    setActiveDetailTab("settings");
    setTestResult(null);
    setTestError("");
    setActiveTestLogId(null);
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
      setTestResult(null);
      setTestError("");
      setActiveTestLogId(null);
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
    if (activeSection !== section) {
      setSelectedAgentId(null);
      setSelectedVersionId(null);
      setDetailModalOpen(false);
      setTestResult(null);
      setTestError("");
      setPublishNote("");
      setActiveDetailTab("settings");
    }
    setActiveSection(section);
  }

  async function uploadAsset(file: File) {
    if (!selected || !selectedCanManageAssets) return;
    const form = new FormData();
    form.append("file", file);
    form.append("usage_mode", assetUsageMode);
    if (assetUsageMode === "rag") {
      setSelectedToolIds((current) => mergeRequiredToolIds(current));
    }
    await apiFetch(`/api/agents/${selected.id}/prompt-assets`, { method: "POST", body: form });
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    await queryClient.invalidateQueries({ queryKey: ["tools"] });
    showToast({ kind: "success", title: "문서 업로드됨", message: `${file.name} 문서가 초안에 추가되었습니다.` });
  }

  async function removeAsset(assetId: string) {
    if (!selectedCanManageAssets) return;
    await deletePromptAsset(assetId);
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "문서 삭제됨" });
  }

  async function addTextAsset() {
    if (!selected || !selectedCanManageAssets || !textAssetContent.trim()) return;
    const fileType = textAssetTitle.toLowerCase().endsWith(".txt") ? "txt" : "md";
    await createTextPromptAsset(selected.id, {
      title: textAssetTitle,
      content: textAssetContent,
      file_type: fileType,
      usage_mode: assetUsageMode,
    });
    if (assetUsageMode === "rag") {
      setSelectedToolIds((current) => mergeRequiredToolIds(current));
    }
    setTextAssetContent("");
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    await queryClient.invalidateQueries({ queryKey: ["tools"] });
    showToast({ kind: "success", title: "문서 추가됨", message: `${textAssetTitle} 문서가 저장되었습니다.` });
  }

  async function changeAssetMode(assetId: string, mode: AssetUsageMode) {
    if (!selected || !selectedCanManageAssets) return;
    await updatePromptAssetMode(selected.id, assetId, mode);
    if (mode === "rag") {
      setSelectedToolIds((current) => mergeRequiredToolIds(current));
    }
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "문서 모드 저장됨" });
  }

  async function promoteAsset(assetId: string) {
    if (!selected || !selectedCanManageAssets) return;
    const updated = await usePromptAssetAsSystemPrompt(selected.id, assetId);
    const version = getDraftVersion(updated) ?? updated.versions[0];
    setPrompt(version.system_prompt);
    setSelectedVersionId(version.id);
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "시스템 프롬프트 저장됨" });
  }

  async function rebuildRag() {
    if (!selected || !selectedCanManageAssets) return;
    const result = await rebuildAgentRagIndex(selected.id);
    setRagStatus(`RAG 인덱스 ${result.chunk_count}개 청크 재생성 완료`);
    showToast({ kind: "success", title: "RAG 인덱스 재생성됨", message: `${result.chunk_count}개 청크를 갱신했습니다.` });
  }

  async function requestPublish() {
    if (!selected || !selectedCanRequestPublish) return;
    if (draftHasChanges) {
      if (!canSubmitAgentForm) return;
      await updateAgentDraft(selected.id, {
        name,
        short_description: description,
        long_description: description,
        system_prompt: prompt,
        model_provider: modelProvider,
        model_name: modelName,
        temperature,
        max_output_tokens: maxOutputTokens,
        tool_ids: mergeRequiredToolIds(selectedToolIds),
        example_questions: normalizedExampleQuestions,
      });
    }
    const publishRequest = await apiFetch<{ agent_version_id: string }>(`/api/agents/${selected.id}/publish-requests`, {
      method: "POST",
      body: JSON.stringify({ note: publishNote.trim() }),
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

  async function approveSelectedPublish() {
    if (!selected || !selectedPendingPublishRequest) return;
    await approvePublishRequest(selectedPendingPublishRequest.id, "Approved from Studio.");
    setActiveSection("published");
    setSelectedVersionId(selectedPendingPublishRequest.agent_version_id);
    await queryClient.invalidateQueries({ queryKey: ["publish-requests"] });
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    await queryClient.invalidateQueries({ queryKey: ["hub-agents"] });
    showToast({ kind: "success", title: "배포 승인됨", message: "Hub에 공개되었습니다." });
  }

  async function saveTools() {
    if (!selected || !selectedCanManageAssets) return;
    await assignAgentTools(selected.id, mergeRequiredToolIds(selectedToolIds));
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "툴 연결 저장됨" });
  }

  async function testAgent() {
    if (!selected || !selectedCanTest || testingAgent || !testInput.trim()) return;
    const startedAt = Date.now();
    const input = testInput.trim();
    const toolIds = selectedCanManageAssets ? mergeRequiredToolIds(selectedToolIds) : undefined;
    setTestingAgent(true);
    setTestError("");
    setTestResult(null);
    setActiveTestLogId(null);
    try {
      const result = await apiFetch<AgentTestResult>(`/api/agents/${selected.id}/test-run`, {
        method: "POST",
        body: JSON.stringify({ input_message: input, version_id: selectedVersion?.id, tool_ids: toolIds }),
      });
      setTestResult(result);
      rememberTestLog(createAgentTestLog({
        input,
        result,
        startedAt,
        provider: modelProvider,
        modelName,
        promptAssetCount: selectedAssetList.length,
        toolCount: toolIds?.length ?? selectedVersion?.tools.length ?? 0,
      }));
    } catch (error) {
      const message = error instanceof Error ? error.message : "테스트 실행에 실패했습니다.";
      setTestError(message);
      rememberTestLog(createAgentTestLog({
        input,
        error: message,
        startedAt,
        provider: modelProvider,
        modelName,
        promptAssetCount: selectedAssetList.length,
        toolCount: toolIds?.length ?? selectedVersion?.tools.length ?? 0,
      }));
    } finally {
      setTestingAgent(false);
    }
  }

  async function runToolSelectionTest(input: string, toolIds: string[]) {
    if (!selected || !selectedCanTest) {
      throw new Error("선택한 버전은 테스트할 수 없습니다.");
    }
    return await apiFetch<AgentTestResult>(`/api/agents/${selected.id}/test-run`, {
      method: "POST",
      body: JSON.stringify({ input_message: input, version_id: selectedVersion?.id, tool_ids: toolIds }),
    });
  }

  function rememberTestLog(log: AgentTestRunLog) {
    if (!selectedVersion?.id) return;
    appendTestLog(selectedVersion.id, log);
    setActiveTestLogId(log.id);
  }

  function selectTestLog(log: AgentTestRunLog) {
    setActiveTestLogId(log.id);
    setTestInput(log.input);
    setTestResult(log.result ?? null);
    setTestError(log.error);
  }

  function clearSelectedTestLogs() {
    if (!selectedVersion?.id) return;
    clearTestLogs(selectedVersion.id);
    setActiveTestLogId(null);
  }

  function sectionCount(section: StudioSection) {
    if (section === "new") return null;
    return sectionCounts[section];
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

  function documentToolOrder(toolType: string) {
    if (toolType === "rag") return 0;
    if (toolType === "grep") return 1;
    return 2;
  }

  function defaultCloneName(sourceName: string) {
    const suffix = " 복제본";
    return `${sourceName.slice(0, 255 - suffix.length)}${suffix}`;
  }

  return (
    <section className="grid gap-3">
      <div className="panel p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Agent Studio</h2>
            <div className="mt-1 text-xs text-slate-500">새 작성, 초안, 배포 예정, 운영 중 항목을 분리해서 관리합니다.</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <AgentModeToggle
              mode={effectiveStudioMode}
              canUseDeveloperMode={canUseDeveloperMode}
              onChange={setStudioMode}
            />
            {selectedPendingPublishRequest ? (
              <button
                className="button button-primary"
                disabled={!selectedCanApprovePublish}
                title={selectedCanApprovePublish ? "검토 중인 버전을 운영 중으로 배포합니다." : "관리자만 배포 승인할 수 있습니다."}
                onClick={approveSelectedPublish}
              >
                <CheckCircle2 size={16} /> 배포 승인
              </button>
            ) : null}
            <button
              className="button"
              disabled={!selectedCanRequestPublish && !selectedCanCancelPublish}
              title={publishButtonTitle(selected, selectedIsDraftView, selectedHasPendingReview, selectedExampleQuestionCount > 0)}
              onClick={selectedCanCancelPublish ? cancelPublish : requestPublish}
            >
              {selectedCanCancelPublish ? <Archive size={16} /> : <Send size={16} />} {publishActionLabel}
            </button>
            <button
              className="button"
              disabled={!selectedCanDelete}
              title={selected?.status === "published" ? "게시된 에이전트는 관리자 비활성화 후 삭제할 수 있습니다." : "삭제"}
              onClick={deleteSelectedAgent}
            >
              <Trash2 size={16} /> 삭제
            </button>
            <button
              className="button"
              disabled={!selectedCanClone || cloningAgent}
              title={selectedCanClone ? "선택한 에이전트 구조를 새 초안으로 복제" : "복제할 에이전트를 선택하세요."}
              onClick={openCloneModal}
            >
              <CopyPlus size={16} /> 복제
            </button>
            <button className="button button-primary" onClick={startNewAgent}>
              <FilePlus2 size={16} /> 새 작성
            </button>
          </div>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
          {studioSections.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            const count = sectionCount(item.id);
            return (
              <button
                key={item.id}
                className={`button h-9 justify-between py-1.5 ${isActive ? "button-primary" : ""}`}
                onClick={() => openSection(item.id)}
              >
                <span className="inline-flex items-center gap-2">
                  <Icon size={16} /> {item.label}
                </span>
                {count !== null ? (
                  <span
                    className={`px-1.5 text-xs ${isActive ? "bg-white text-slate-900" : "bg-slate-900 text-white"}`}
                    style={{ borderRadius: 999 }}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {activeSection !== "new" ? (
          <div className="mt-3">
            <AgentSetupGuide mode={effectiveStudioMode} isAdmin={canUseDeveloperMode} />
          </div>
        ) : null}

        {activeSection === "new" ? (
          <AgentStudioCreatePanel
            mode={effectiveStudioMode}
            selectedStarterTemplateId={selectedStarterTemplateId}
            hasManagedModelProfile={hasManagedModelProfile}
            setupItems={newSetupItems}
            canCreate={canSubmitAgentForm}
            name={name}
            description={description}
            prompt={prompt}
            exampleQuestions={exampleQuestions}
            modelProvider={modelProvider}
            modelName={modelName}
            temperature={temperature}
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
                  emptyText="작성 중인 초안이 없습니다."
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
                  onSelect={(agent, version) => selectAgent(agent, version, "review")}
                />
              ) : null}
              {activeSection === "published" ? (
                <AgentList
                  agents={publishedAgents}
                  selectedAgentId={selectedAgentId}
                  selectedVersionId={selectedVersionId}
                  emptyText="운영 중인 에이전트가 없습니다."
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
                  emptyText="비활성 에이전트가 없습니다."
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
                  effectiveStudioMode={effectiveStudioMode}
                  name={name}
                  description={description}
                  prompt={prompt}
                  exampleQuestions={exampleQuestions}
                  modelProvider={modelProvider}
                  modelName={modelName}
                  temperature={temperature}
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

function hasDraftFormChanges(
  agent: Agent,
  version: AgentVersion,
  current: {
    name: string;
    description: string;
    prompt: string;
    exampleQuestions: string[];
    modelProvider: string;
    modelName: string;
    temperature: number;
    maxOutputTokens: number;
    toolIds: string[];
  },
) {
  return (
    agent.name !== current.name ||
    agent.short_description !== current.description ||
    agent.long_description !== current.description ||
    version.system_prompt !== current.prompt ||
    version.model_provider !== current.modelProvider ||
    version.model_name !== current.modelName ||
    version.temperature !== current.temperature ||
    version.max_output_tokens !== current.maxOutputTokens ||
    !sameOrderedList(version.example_questions, current.exampleQuestions) ||
    !sameOrderedList(version.tools.map((tool) => tool.id), current.toolIds)
  );
}

function sameOrderedList(left: string[], right: string[]) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}
