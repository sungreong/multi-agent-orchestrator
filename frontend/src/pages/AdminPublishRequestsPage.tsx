import {
  BadgeCheck,
  Bot,
  BookOpenText,
  ClipboardCheck,
  LayoutDashboard,
  Settings2,
  SlidersHorizontal,
  Users,
  Wrench,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { streamPost } from "../api/client";
import {
  approvePublishRequest,
  approveSignupRequest,
  createAdminTool,
  createAdminUser,
  createAgentDraftFromVersion,
  createOfficialAgent,
  deleteAdminAgent,
  deleteAdminTool,
  deleteAdminUser,
  deactivateAdminUser,
  disableOfficialAgent,
  getToolRuntimeInfo,
  getPublishRequest,
  listAdminAgentDbRows,
  listAdminAgents,
  listAdminSignupRequests,
  listAdminTools,
  listAdminUsers,
  listHubAgents,
  listPublishRequests,
  reactivateAdminUser,
  reactivateOfficialAgent,
  rejectPublishRequest,
  rejectSignupRequest,
  requestAdminPasswordReset,
  updateAdminTool,
  updateAdminUser,
  validateAdminToolScriptWithPackages,
  type ToolScriptValidationResult,
} from "../api/endpoints";
import { AdminDashboardPanel } from "../components/AdminDashboardPanel";
import { AdminAgentCatalogPanel, type CatalogAgentTestResult } from "../components/admin/AdminAgentCatalogPanel";
import { AdminAgentsPanel } from "../components/admin/AdminAgentsPanel";
import { AdminHelpGuidesPanel } from "../components/admin/AdminHelpGuidesPanel";
import { AdminPublishReviewPanel } from "../components/admin/AdminPublishReviewPanel";
import { AdminRuntimeSettingsPanel } from "../components/admin/AdminRuntimeSettingsPanel";
import { AdminToolsPanel, type ToolTestCaseDraft } from "../components/admin/AdminToolsPanel";
import { AdminUsersPanel } from "../components/admin/AdminUsersPanel";
import { DEFAULT_TOOL_TEMPLATE } from "../components/admin/toolTemplates";
import {
  payloadExampleFromSchema,
  savedTestCasesFromDrafts,
  testCaseDraftFromPayload,
  testCaseDraftsFromSaved,
  testCaseDraftsFromTemplate,
} from "../components/admin/toolTestCaseDrafts";
import { useToolAuthoringAssist } from "../components/admin/useToolAuthoringAssist";
import { useToolTestRunner } from "../components/admin/useToolTestRunner";
import { ModelProfilePanel } from "../components/ModelProfilePanel";
import { getDraftVersion } from "./agentBuilderUtils";
import { useToastStore } from "../stores/toastStore";
import type { AgentCard, ToolExecutionStrategy } from "../types/domain";

type AdminTab = "dashboard" | "users" | "tools" | "models" | "settings" | "guides" | "agents" | "catalog" | "publish";
type StudioFocusTab = "settings" | "documents" | "tools" | "test";
type Props = { onOpenStudioDraft?: (agentId: string, detailTab?: StudioFocusTab) => void };

const adminTabs = [
  { id: "dashboard", label: "운영", icon: LayoutDashboard },
  { id: "users", label: "사용자", icon: Users },
  { id: "tools", label: "Tools", icon: Wrench },
  { id: "models", label: "Models", icon: SlidersHorizontal },
  { id: "settings", label: "설정", icon: Settings2 },
  { id: "guides", label: "도움말", icon: BookOpenText },
  { id: "agents", label: "공식 Agent", icon: Bot },
  { id: "catalog", label: "공개 Hub", icon: BadgeCheck },
  { id: "publish", label: "배포 검토", icon: ClipboardCheck },
] as const;
const ADMIN_QUERY_STALE_MS = 30_000;

export function AdminPublishRequestsPage({ onOpenStudioDraft }: Props) {
  const queryClient = useQueryClient();
  const showToast = useToastStore((state) => state.show);
  const [activeAdminTab, setActiveAdminTab] = useState<AdminTab>("dashboard");
  const { data: publishRequests = [] } = useQuery({ queryKey: ["publish-requests"], queryFn: listPublishRequests, staleTime: ADMIN_QUERY_STALE_MS });
  const { data: users = [] } = useQuery({ queryKey: ["admin-users"], queryFn: listAdminUsers, staleTime: ADMIN_QUERY_STALE_MS });
  const { data: signupRequests = [] } = useQuery({ queryKey: ["admin-signup-requests"], queryFn: () => listAdminSignupRequests(), staleTime: ADMIN_QUERY_STALE_MS });
  const { data: tools = [] } = useQuery({ queryKey: ["admin-tools"], queryFn: listAdminTools, staleTime: ADMIN_QUERY_STALE_MS });
  const { data: toolRuntimeInfo } = useQuery({
    queryKey: ["admin-tool-runtime-info"],
    queryFn: getToolRuntimeInfo,
    enabled: activeAdminTab === "tools",
    staleTime: ADMIN_QUERY_STALE_MS,
  });
  const { data: adminAgents = [] } = useQuery({ queryKey: ["admin-agents"], queryFn: listAdminAgents, staleTime: ADMIN_QUERY_STALE_MS });
  const { data: officialAgents = [] } = useQuery({ queryKey: ["hub-agents"], queryFn: listHubAgents, staleTime: ADMIN_QUERY_STALE_MS });
  const [showAgentDbRows, setShowAgentDbRows] = useState(false);
  const { data: agentDbRows = [], refetch: refetchAgentDbRows } = useQuery({
    queryKey: ["admin-agent-db-rows"],
    queryFn: listAdminAgentDbRows,
    enabled: false,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [newUserEmail, setNewUserEmail] = useState("new.user@example.com");
  const [newUserName, setNewUserName] = useState("New User");
  const [newUserRole, setNewUserRole] = useState<"user" | "admin">("user");
  const [newUserDepartment, setNewUserDepartment] = useState("Product");

  const [selectedToolId, setSelectedToolId] = useState<string | null>(null);
  const [toolName, setToolName] = useState(DEFAULT_TOOL_TEMPLATE.name);
  const [toolDescription, setToolDescription] = useState(DEFAULT_TOOL_TEMPLATE.toolDescription);
  const [toolType, setToolType] = useState("python");
  const [toolExecutionStrategy, setToolExecutionStrategy] = useState<ToolExecutionStrategy>("sandbox");
  const [toolGroupName, setToolGroupName] = useState(DEFAULT_TOOL_TEMPLATE.groupName);
  const [toolPackageNames, setToolPackageNames] = useState<string[]>(DEFAULT_TOOL_TEMPLATE.packageNames);
  const [toolScript, setToolScript] = useState(DEFAULT_TOOL_TEMPLATE.script);
  const [toolInputSchema, setToolInputSchema] = useState<Record<string, unknown>>(DEFAULT_TOOL_TEMPLATE.inputSchema);
  const [toolTimeout, setToolTimeout] = useState(DEFAULT_TOOL_TEMPLATE.timeout);
  const [toolStatus, setToolStatus] = useState<"active" | "inactive">("active");
  const [toolTestCases, setToolTestCases] = useState<ToolTestCaseDraft[]>(testCaseDraftsFromTemplate(DEFAULT_TOOL_TEMPLATE));
  const [toolValidation, setToolValidation] = useState<ToolScriptValidationResult | null>(null);
  const [validatingToolScript, setValidatingToolScript] = useState(false);
  const [toolEditorOpen, setToolEditorOpen] = useState(false);
  const toolValidationCache = useRef(new Map<string, ToolScriptValidationResult>());
  const latestToolValidationKey = useRef("");

  const [selectedAdminAgentId, setSelectedAdminAgentId] = useState<string | null>(null);
  const [adminAgentName, setAdminAgentName] = useState("운영 에이전트");
  const [adminAgentDescription, setAdminAgentDescription] = useState("관리자 화면에서 운영할 에이전트입니다.");
  const [adminAgentPrompt, setAdminAgentPrompt] = useState("You are an enterprise admin-managed agent.");
  const [adminAgentModelProvider, setAdminAgentModelProvider] = useState("fake");
  const [adminAgentModelName, setAdminAgentModelName] = useState("fake-deterministic");
  const [adminAgentTemperature, setAdminAgentTemperature] = useState(0.2);
  const [adminAgentMaxTokens, setAdminAgentMaxTokens] = useState(800);
  const [adminAgentToolIds, setAdminAgentToolIds] = useState<string[]>([]);
  const [testAgentId, setTestAgentId] = useState("");
  const [testInput, setTestInput] = useState("이 공식 에이전트가 운영 정책 관점에서 정상 답변하는지 확인해줘.");
  const [testOutput, setTestOutput] = useState("");
  const [testing, setTesting] = useState(false);
  const [testingAgentId, setTestingAgentId] = useState<string | null>(null);
  const [disablingAgentId, setDisablingAgentId] = useState<string | null>(null);
  const [reactivatingAgentId, setReactivatingAgentId] = useState<string | null>(null);
  const [openingDraftAgentId, setOpeningDraftAgentId] = useState<string | null>(null);
  const [catalogTestResults, setCatalogTestResults] = useState<Record<string, CatalogAgentTestResult>>({});

  const { data: detail } = useQuery({
    queryKey: ["publish-request", selectedId],
    queryFn: () => getPublishRequest(selectedId!),
    enabled: Boolean(selectedId),
  });
  const reviewVersion = detail?.agent.versions.find((version) => version.id === detail.request.agent_version_id);
  const selectedUser = users.find((user) => user.id === selectedUserId);
  const selectedTool = tools.find((tool) => tool.id === selectedToolId);
  const selectedAdminAgent = selectedAdminAgentId
    ? adminAgents.find((agent) => agent.id === selectedAdminAgentId)
    : null;
  const selectedAdminVersion =
    (selectedAdminAgent ? getDraftVersion(selectedAdminAgent) : undefined)
    ?? selectedAdminAgent?.versions.find((version) => version.id === selectedAdminAgent.current_published_version_id)
    ?? selectedAdminAgent?.versions[0];
  const pendingReviewCount = publishRequests.filter((request) => request.status === "pending").length;
  const pendingSignupCount = signupRequests.filter((request) => request.status === "pending").length;
  const {
    toolAiTarget,
    setToolAiTarget,
    toolAiInstruction,
    setToolAiInstruction,
    toolAiOutput,
    toolAiRunning,
    toolAiSuggestionDraft,
    clearToolAiOutput,
    runToolAuthoringAssist,
    applyToolAiSuggestion,
    confirmToolAiSuggestion,
    cancelToolAiSuggestion,
  } = useToolAuthoringAssist({
    adminAgents,
    name: toolName,
    description: toolDescription,
    toolType,
    executionStrategy: toolExecutionStrategy,
    groupName: toolGroupName,
    packageNames: toolPackageNames,
    script: toolScript,
    inputSchema: toolInputSchema,
    timeout: toolTimeout,
    testCases: toolTestCases,
    runtimeInfo: toolRuntimeInfo,
    validationResult: toolValidation,
    showToast,
    setPackageNames: setToolPackageNames,
    setScript: setToolScript,
    setInputSchema: setToolInputSchema,
    setValidationResult: setToolValidation,
  });

  useEffect(() => {
    if (!selectedTool) return;
    setToolName(selectedTool.name);
    setToolDescription(selectedTool.description);
    setToolType(selectedTool.tool_type || "python");
    setToolExecutionStrategy(selectedTool.execution_strategy || defaultToolExecutionStrategy(selectedTool.tool_type));
    setToolGroupName(selectedTool.group_name || "기본");
    setToolPackageNames(selectedTool.package_names ?? []);
    setToolScript(selectedTool.script_code);
    setToolInputSchema(selectedTool.input_schema_json);
    setToolTimeout(selectedTool.timeout_seconds);
    setToolStatus(selectedTool.status === "inactive" ? "inactive" : "active");
    const payload = payloadExampleFromSchema(selectedTool.input_schema_json, selectedTool.name);
    setToolTestCases(testCaseDraftsFromSaved(selectedTool.test_cases_json, payload));
    setToolValidation(null);
    clearToolAiOutput();
  }, [selectedTool?.id]);

  useEffect(() => {
    if (activeAdminTab !== "tools" || !toolEditorOpen) return;
    if (!toolScript.trim()) {
      setToolValidation(null);
      return;
    }
    const validationKey = toolValidationKey(toolScript);
    const cachedResult = toolValidationCache.current.get(validationKey);
    if (cachedResult) {
      setToolValidation(cachedResult);
      setValidatingToolScript(false);
      return;
    }
    latestToolValidationKey.current = validationKey;
    const timeoutId = window.setTimeout(async () => {
      setValidatingToolScript(true);
      try {
        const result = await validateAdminToolScriptWithPackages(toolScript, []);
        toolValidationCache.current.set(validationKey, result);
        if (latestToolValidationKey.current === validationKey) {
          setToolValidation(result);
        }
      } catch (error) {
        if (latestToolValidationKey.current === validationKey) {
          setToolValidation(toolValidationFailure(actionErrorMessage(error)));
        }
      } finally {
        if (latestToolValidationKey.current === validationKey) {
          setValidatingToolScript(false);
        }
      }
    }, 600);
    return () => window.clearTimeout(timeoutId);
  }, [activeAdminTab, toolEditorOpen, toolScript]);
  useEffect(() => {
    if (!selectedUser) return;
    setNewUserEmail(selectedUser.email);
    setNewUserName(selectedUser.display_name);
    setNewUserRole(selectedUser.role);
    setNewUserDepartment(selectedUser.department ?? "");
  }, [selectedUser?.id]);
  useEffect(() => {
    if (!selectedAdminAgent || !selectedAdminVersion) return;
    setAdminAgentName(selectedAdminAgent.name);
    setAdminAgentDescription(selectedAdminAgent.short_description);
    setAdminAgentPrompt(selectedAdminVersion.system_prompt);
    setAdminAgentModelProvider(selectedAdminVersion.model_provider);
    setAdminAgentModelName(selectedAdminVersion.model_name);
    setAdminAgentTemperature(selectedAdminVersion.temperature);
    setAdminAgentMaxTokens(selectedAdminVersion.max_output_tokens);
    setAdminAgentToolIds(selectedAdminVersion.tools.map((tool) => tool.id));
  }, [selectedAdminAgent?.id, selectedAdminVersion?.id]);
  async function withToast(title: string, action: () => Promise<void>, message?: string) {
    try {
      await action();
      showToast({ kind: "success", title, message });
    } catch (error) {
      showToast({
        kind: "error",
        title: "작업을 완료하지 못했습니다",
        message: actionErrorMessage(error),
        durationMs: 7000,
      });
    }
  }
function actionErrorMessage(error: unknown, fallback = "잠시 후 다시 시도하세요.") {
  return error instanceof Error ? error.message : fallback;
}
function defaultToolExecutionStrategy(toolType: string): ToolExecutionStrategy {
  return toolType === "rag" || toolType === "grep" ? "host_context" : "sandbox";
}
function toolValidationKey(scriptCode: string) {
  return JSON.stringify({
    scriptCode,
  });
}
  function newUserDraft() {
    setSelectedUserId(null);
    setNewUserEmail("new.user@example.com");
    setNewUserName("New User");
    setNewUserRole("user");
    setNewUserDepartment("Product");
  }
  async function review(action: "approve" | "reject") {
    if (!selectedId) return;
    await withToast(action === "approve" ? "게시 요청 승인됨" : "게시 요청 반려됨", async () => {
      if (action === "approve") {
        await approvePublishRequest(selectedId, "Approved for MVP catalog.");
      } else {
        await rejectPublishRequest(selectedId, "Rejected by admin review.");
      }
      await queryClient.invalidateQueries({ queryKey: ["publish-requests"] });
      await queryClient.invalidateQueries({ queryKey: ["publish-request", selectedId] });
    });
  }

  async function saveUser() {
    await withToast(selectedUserId ? "사용자 변경 저장됨" : "사용자 등록됨", async () => {
      if (selectedUserId) {
        await updateAdminUser(selectedUserId, {
          display_name: newUserName,
          role: newUserRole,
          department: newUserDepartment,
        });
      } else {
        const user = await createAdminUser({
          email: newUserEmail,
          display_name: newUserName,
          role: newUserRole,
          department: newUserDepartment,
        });
        setSelectedUserId(user.id);
      }
      await queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    });
  }

  async function toggleUserRole(userId: string, role: "user" | "admin") {
    await withToast("사용자 권한 변경됨", async () => {
      await updateAdminUser(userId, { role });
      await queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    });
  }

  async function toggleUserStatus(userId: string, status: "active" | "inactive") {
    await withToast(status === "active" ? "사용자 비활성화됨" : "사용자 재활성화됨", async () => {
      if (status === "active") {
        await deactivateAdminUser(userId, "Disabled by admin governance panel.");
      } else {
        await reactivateAdminUser(userId);
      }
      await queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    });
  }

  async function deleteUser(userId: string) {
    if (!window.confirm("계정을 영구 삭제하지 않고 비활성화 상태로 전환할까요?")) return;
    await withToast("사용자 제거 처리됨", async () => {
      await deleteAdminUser(userId);
      if (selectedUserId === userId) newUserDraft();
      await queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    });
  }

  async function passwordReset(userId: string) {
    await withToast("비밀번호 초기화 요청 기록됨", async () => {
      await requestAdminPasswordReset(userId);
      await queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    }, "현재 mock 인증 단계라 실제 비밀번호는 변경하지 않고 감사 로그만 남깁니다.");
  }

  async function approveSignup(
    requestId: string,
    payload: {
      display_name?: string;
      role: "user" | "admin";
      department?: string | null;
      comment?: string;
    },
  ) {
    await withToast("가입 요청 승인됨", async () => {
      await approveSignupRequest(requestId, payload);
      await queryClient.invalidateQueries({ queryKey: ["admin-signup-requests"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    });
  }

  async function rejectSignup(requestId: string, comment: string) {
    await withToast("가입 요청 반려됨", async () => {
      await rejectSignupRequest(requestId, comment);
      await queryClient.invalidateQueries({ queryKey: ["admin-signup-requests"] });
    });
  }

  function newToolDraft() {
    setSelectedToolId(null);
    setToolName(DEFAULT_TOOL_TEMPLATE.name);
    setToolDescription(DEFAULT_TOOL_TEMPLATE.toolDescription);
    setToolType("python");
    setToolExecutionStrategy("sandbox");
    setToolGroupName(DEFAULT_TOOL_TEMPLATE.groupName);
    setToolPackageNames([]);
    setToolScript(DEFAULT_TOOL_TEMPLATE.script);
    setToolInputSchema(DEFAULT_TOOL_TEMPLATE.inputSchema);
    setToolTimeout(DEFAULT_TOOL_TEMPLATE.timeout);
    setToolStatus("active");
    setToolTestCases(testCaseDraftsFromTemplate(DEFAULT_TOOL_TEMPLATE));
    setToolValidation(null);
    clearToolAiOutput();
  }

  function changeToolScript(value: string) {
    setToolScript(value);
    setToolValidation(null);
    clearToolAiOutput();
  }

  function changeToolPackageNames(value: string[]) {
    setToolPackageNames(value);
    setToolValidation(null);
    clearToolAiOutput();
  }

  function changeToolType(value: string) {
    setToolType(value);
    setToolExecutionStrategy(defaultToolExecutionStrategy(value));
    setToolValidation(null);
    clearToolAiOutput();
  }

  async function saveTool() {
    await withToast(selectedToolId ? "Tool 변경 저장됨" : "Tool 등록됨", async () => {
      const payload = {
        name: toolName,
        description: toolDescription,
        tool_type: toolType,
        execution_strategy: toolExecutionStrategy,
        group_name: toolGroupName,
        script_code: toolScript,
        input_schema_json: toolInputSchema,
        package_names: [],
        test_cases_json: savedTestCasesFromDrafts(toolTestCases),
        timeout_seconds: toolTimeout,
        status: toolStatus,
      };
      const saved = selectedToolId ? await updateAdminTool(selectedToolId, payload) : await createAdminTool(payload);
      setSelectedToolId(saved.id);
      await queryClient.invalidateQueries({ queryKey: ["admin-tools"] });
      await queryClient.invalidateQueries({ queryKey: ["tools"] });
    });
  }

  function updateToolTestCase(caseId: string, patch: Partial<ToolTestCaseDraft>) {
    setToolTestCases((current) => current.map((testCase) => (testCase.id === caseId ? { ...testCase, ...patch } : testCase)));
  }

  const { runToolTestCase, runAllToolTestCases } = useToolTestRunner({
    selectedToolId,
    testCases: toolTestCases,
    updateTestCase: updateToolTestCase,
    showToast,
  });

  function addToolTestCase() {
    const payload = payloadExampleFromSchema(toolInputSchema, toolName);
    setToolTestCases((current) => [...current, testCaseDraftFromPayload(payload, `테스트 ${current.length + 1}`)]);
  }

  function deleteToolTestCase(caseId: string) {
    setToolTestCases((current) => current.filter((testCase) => testCase.id !== caseId));
  }

  async function validateToolScriptDraft() {
    const validationKey = toolValidationKey(toolScript);
    const cachedResult = toolValidationCache.current.get(validationKey);
    if (cachedResult) {
      setToolValidation(cachedResult);
      showToast({
        kind: cachedResult.ok ? "success" : "warning",
        title: cachedResult.ok ? "코드 검사 통과" : "코드 검사 필요",
        message: cachedResult.ok ? cachedResult.message : cachedResult.error || cachedResult.message,
      });
      return;
    }
    latestToolValidationKey.current = validationKey;
    setValidatingToolScript(true);
    try {
      const result = await validateAdminToolScriptWithPackages(toolScript, []);
      toolValidationCache.current.set(validationKey, result);
      if (latestToolValidationKey.current === validationKey) {
        setToolValidation(result);
      }
      showToast({
        kind: result.ok ? "success" : "warning",
        title: result.ok ? "코드 검사 통과" : "코드 검사 필요",
        message: result.ok ? result.message : result.error || result.message,
      });
    } catch (error) {
      const message = actionErrorMessage(error);
      if (latestToolValidationKey.current === validationKey) {
        setToolValidation(toolValidationFailure(message));
      }
      showToast({
        kind: "error",
        title: "코드 검사를 실행하지 못했습니다",
        message,
      });
    } finally {
      if (latestToolValidationKey.current === validationKey) {
        setValidatingToolScript(false);
      }
    }
  }

  async function deleteTool(toolId = selectedToolId) {
    if (!toolId) return;
    await withToast("Tool 삭제됨", async () => {
      await deleteAdminTool(toolId);
      if (selectedToolId === toolId) newToolDraft();
      await queryClient.invalidateQueries({ queryKey: ["admin-tools"] });
      await queryClient.invalidateQueries({ queryKey: ["tools"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-agents"] });
    });
  }

  async function toggleToolStatus(toolId: string, status: "active" | "inactive" | "deleted") {
    if (status === "deleted") return;
    await withToast(status === "active" ? "Tool 비활성화됨" : "Tool 활성화됨", async () => {
      await updateAdminTool(toolId, { status: status === "active" ? "inactive" : "active" });
      await queryClient.invalidateQueries({ queryKey: ["admin-tools"] });
      await queryClient.invalidateQueries({ queryKey: ["tools"] });
    });
  }

  function newAdminAgentDraft() {
    setSelectedAdminAgentId(null);
    setAdminAgentName("운영 에이전트");
    setAdminAgentDescription("관리자 화면에서 운영할 에이전트입니다.");
    setAdminAgentPrompt("You are an enterprise admin-managed agent.");
    setAdminAgentModelProvider("fake");
    setAdminAgentModelName("fake-deterministic");
    setAdminAgentTemperature(0.2);
    setAdminAgentMaxTokens(800);
    setAdminAgentToolIds([]);
  }

  async function saveAdminAgent() {
    if (selectedAdminAgentId) {
      await openStudioDraft(selectedAdminAgentId);
      return;
    }
    await withToast("공식 에이전트 등록됨", async () => {
      const agent = await createOfficialAgent({
        name: adminAgentName,
        short_description: adminAgentDescription,
        long_description: adminAgentDescription,
        system_prompt: adminAgentPrompt,
        model_provider: adminAgentModelProvider,
        model_name: adminAgentModelName,
        temperature: adminAgentTemperature,
        max_output_tokens: adminAgentMaxTokens,
        tool_ids: adminAgentToolIds,
      });
      setSelectedAdminAgentId(agent.id);
      setTestAgentId(agent.id);
      await queryClient.invalidateQueries({ queryKey: ["admin-agents"] });
      await queryClient.invalidateQueries({ queryKey: ["hub-agents"] });
      await queryClient.invalidateQueries({ queryKey: ["tools"] });
    });
  }

  async function openStudioDraft(agentId = selectedAdminAgentId, detailTab: StudioFocusTab = "settings") {
    if (!agentId || openingDraftAgentId) return;
    const agent = adminAgents.find((item) => item.id === agentId);
    if (!agent) return;
    setOpeningDraftAgentId(agentId);
    try {
      const draft = getDraftVersion(agent);
      const source =
        agent.versions.find((version) => version.id === agent.current_published_version_id)
        ?? agent.versions.find((version) => version.lifecycle_status === "published")
        ?? [...agent.versions].sort((left, right) => right.version_number - left.version_number)[0];
      if (!draft) {
        if (!source) throw new Error("초안으로 복사할 운영 버전이 없습니다.");
        await createAgentDraftFromVersion(agentId, { source_version_id: source.id });
        showToast({ kind: "success", title: "관리 초안 생성됨", message: "Studio 내 초안에서 이어서 수정하세요." });
      }
      await queryClient.invalidateQueries({ queryKey: ["admin-agents"] });
      await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
      onOpenStudioDraft?.(agentId, detailTab);
    } catch (error) {
      showToast({
        kind: "error",
        title: "관리 초안을 열지 못했습니다",
        message: actionErrorMessage(error),
        durationMs: 7000,
      });
    } finally {
      setOpeningDraftAgentId(null);
    }
  }

  async function archiveAdminAgent(agentId = selectedAdminAgentId) {
    if (!agentId) return;
    await withToast("에이전트 보관됨", async () => {
      await deleteAdminAgent(agentId);
      if (selectedAdminAgentId === agentId) newAdminAgentDraft();
      if (testAgentId === agentId) setTestAgentId("");
      await queryClient.invalidateQueries({ queryKey: ["admin-agents"] });
      await queryClient.invalidateQueries({ queryKey: ["hub-agents"] });
    });
  }

  async function disableOfficial(agentId: string) {
    if (disablingAgentId) return;
    setDisablingAgentId(agentId);
    try {
      await withToast("공식 에이전트 Hub 중지됨", async () => {
        await disableOfficialAgent(agentId);
        if (testAgentId === agentId) setTestAgentId("");
        setCatalogTestResults((current) => {
          const next = { ...current };
          delete next[agentId];
          return next;
        });
        await queryClient.invalidateQueries({ queryKey: ["hub-agents"] });
        await queryClient.invalidateQueries({ queryKey: ["admin-agents"] });
      });
    } finally {
      setDisablingAgentId(null);
    }
  }

  async function reactivateOfficial(agentId: string) {
    if (reactivatingAgentId) return;
    setReactivatingAgentId(agentId);
    try {
      await withToast("공식 에이전트 Hub 재개됨", async () => {
        await reactivateOfficialAgent(agentId);
        await queryClient.invalidateQueries({ queryKey: ["hub-agents"] });
        await queryClient.invalidateQueries({ queryKey: ["admin-agents"] });
      });
    } finally {
      setReactivatingAgentId(null);
    }
  }

  async function runOfficialTest(agentId = testAgentId, versionId?: string, agentName?: string) {
    if (!agentId || !testInput.trim() || testing) return;
    const input = testInput.trim();
    const startedAt = new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
    const isCatalogTest = Boolean(versionId && agentName);
    setTesting(true);
    setTestingAgentId(agentId);
    setTestOutput("");
    if (isCatalogTest) {
      setCatalogTestResults((current) => ({
        ...current,
        [agentId]: {
          agentId,
          agentName: agentName ?? "",
          input,
          output: "",
          status: "running",
          updatedAt: startedAt,
        },
      }));
    }
    let output = "";
    let streamFailure = "";
    const updateCatalogResult = (status: CatalogAgentTestResult["status"], nextOutput: string) => {
      if (!isCatalogTest) return;
      setCatalogTestResults((current) => ({
        ...current,
        [agentId]: {
          agentId,
          agentName: agentName ?? "",
          input,
          output: nextOutput,
          status,
          updatedAt: new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }),
        },
      }));
    };
    try {
      await streamPost(
        "/api/chat/runs/stream",
        {
          input_message: input,
          ...(versionId ? { selected_agent_version_ids: [versionId] } : { selected_agent_ids: [agentId] }),
          execution_mode: versionId ? "single_agent" : "all_selected_multi_agent",
        },
        (event, data) => {
          if (event === "token.delta") {
            output += String(data.token ?? "");
            setTestOutput(output);
            updateCatalogResult("running", output);
          }
          if (event === "guardrail.blocked" || event === "run.failed") {
            output = String(data.error ?? data.errors ?? "실행이 중단되었습니다.");
            streamFailure = output;
            setTestOutput(output);
            updateCatalogResult("error", output);
          }
          if (event === "run.completed" && !output) {
            output = String(data.final_answer ?? "");
            setTestOutput(output);
            updateCatalogResult("success", output);
          }
        },
      );
      if (streamFailure) throw new Error(streamFailure);
      updateCatalogResult("success", output);
      showToast({ kind: "success", title: "에이전트 테스트 완료" });
    } catch (error) {
      updateCatalogResult("error", actionErrorMessage(error, "스트림 실행에 실패했습니다."));
      showToast({
        kind: "error",
        title: "에이전트 테스트 실패",
        message: actionErrorMessage(error, "스트림 실행에 실패했습니다."),
        durationMs: 7000,
      });
    } finally {
      await queryClient.invalidateQueries({ queryKey: ["hub-agents"] });
      setTesting(false);
      setTestingAgentId(null);
    }
  }

  function runCatalogAgentTest(agent: AgentCard) {
    return runOfficialTest(agent.agent_id, agent.version_id, agent.name);
  }

  async function loadAgentDbRows() {
    await withToast("Agent DB 행 조회 완료", async () => {
      setShowAgentDbRows(true);
      await refetchAgentDbRows();
    });
  }

  return (
    <section className="grid gap-5">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(25rem,28rem)] xl:items-start">
        <div>
          <h2 className="text-2xl font-semibold tracking-normal text-slate-950">Admin Governance</h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            운영 상태를 스캔하고 사용자, 도구, 모델, 에이전트, 배포 검토를 같은 콘솔에서 처리합니다.
          </p>
        </div>
        <div className="admin-header-summary" aria-label="Admin status summary">
          <button className="admin-header-stat" data-active={activeAdminTab === "users"} onClick={() => setActiveAdminTab("users")} type="button">
            <span className="admin-header-stat__label">사용자</span>
            <span className="admin-header-stat__value">{users.length}</span>
            <span className="admin-header-stat__detail">{users.filter((user) => user.status === "active").length} 활성</span>
          </button>
          <button
            className="admin-header-stat"
            data-active={activeAdminTab === "users" && pendingSignupCount > 0}
            data-state={pendingSignupCount ? "attention" : "idle"}
            onClick={() => setActiveAdminTab("users")}
            type="button"
          >
            <span className="admin-header-stat__label">가입 요청</span>
            <span className="admin-header-stat__value">{pendingSignupCount}</span>
            <span className="admin-header-stat__detail">대기</span>
          </button>
          <button className="admin-header-stat" data-active={activeAdminTab === "tools"} onClick={() => setActiveAdminTab("tools")} type="button">
            <span className="admin-header-stat__label">도구</span>
            <span className="admin-header-stat__value">{tools.length}</span>
            <span className="admin-header-stat__detail">{tools.filter((tool) => tool.status === "active").length} 활성</span>
          </button>
          <button
            className="admin-header-stat"
            data-active={activeAdminTab === "publish"}
            data-state={pendingReviewCount ? "attention" : "idle"}
            onClick={() => setActiveAdminTab("publish")}
            type="button"
          >
            <span className="admin-header-stat__label">검토</span>
            <span className="admin-header-stat__value">{pendingReviewCount}</span>
            <span className="admin-header-stat__detail">대기</span>
          </button>
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 pb-2" role="tablist" aria-label="Admin sections">
        {adminTabs.map((item) => {
          const Icon = item.icon;
          const isActive = activeAdminTab === item.id;
          return (
            <button
              key={item.id}
              role="tab"
              aria-selected={isActive}
              className={`button h-10 shrink-0 px-3 ${isActive ? "button-primary" : "bg-transparent"}`}
              onClick={() => setActiveAdminTab(item.id)}
            >
              <Icon size={16} /> {item.label}
              {item.id === "users" && pendingSignupCount ? (
                <span
                  className={`ml-1 inline-flex h-5 min-w-5 items-center justify-center px-1 text-xs ${isActive ? "bg-white text-slate-900" : "bg-slate-900 text-white"}`}
                  style={{ borderRadius: 999 }}
                >
                  {pendingSignupCount}
                </span>
              ) : null}
              {item.id === "publish" && pendingReviewCount ? (
                <span
                  className={`ml-1 inline-flex h-5 min-w-5 items-center justify-center px-1 text-xs ${isActive ? "bg-white text-slate-900" : "bg-slate-900 text-white"}`}
                  style={{ borderRadius: 999 }}
                >
                  {pendingReviewCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {activeAdminTab === "dashboard" ? (
        <AdminDashboardPanel
          agents={adminAgents}
          debugRows={agentDbRows}
          showDebugRows={showAgentDbRows}
          onLoadDebugRows={loadAgentDbRows}
          onOpenPublishReview={() => setActiveAdminTab("publish")}
        />
      ) : null}

      {activeAdminTab === "users" ? (
        <AdminUsersPanel
          users={users}
          signupRequests={signupRequests}
          selectedUserId={selectedUserId}
          email={newUserEmail}
          name={newUserName}
          role={newUserRole}
          department={newUserDepartment}
          onSelect={setSelectedUserId}
          onNew={newUserDraft}
          onEmailChange={setNewUserEmail}
          onNameChange={setNewUserName}
          onRoleChange={setNewUserRole}
          onDepartmentChange={setNewUserDepartment}
          onSave={saveUser}
          onToggleRole={toggleUserRole}
          onToggleStatus={toggleUserStatus}
          onDelete={deleteUser}
          onPasswordReset={passwordReset}
          onApproveSignupRequest={approveSignup}
          onRejectSignupRequest={rejectSignup}
        />
      ) : null}

      {activeAdminTab === "tools" ? (
        <AdminToolsPanel
          tools={tools}
          selectedToolId={selectedToolId}
          name={toolName}
          description={toolDescription}
          toolType={toolType}
          executionStrategy={toolExecutionStrategy}
          groupName={toolGroupName}
          packageNames={toolPackageNames}
          script={toolScript}
          inputSchema={toolInputSchema}
          timeout={toolTimeout}
          status={toolStatus}
          testCases={toolTestCases}
          runtimeInfo={toolRuntimeInfo}
          validationResult={toolValidation}
          validationPending={validatingToolScript}
          aiAssistTarget={toolAiTarget}
          aiAssistInstruction={toolAiInstruction}
          aiAssistOutput={toolAiOutput}
          aiAssistPending={toolAiRunning}
          aiAssistSuggestionDraft={toolAiSuggestionDraft}
          onEditorOpenChange={setToolEditorOpen}
          onSelect={setSelectedToolId}
          onNew={newToolDraft}
          onNameChange={setToolName}
          onDescriptionChange={setToolDescription}
          onToolTypeChange={changeToolType}
          onExecutionStrategyChange={setToolExecutionStrategy}
          onGroupNameChange={setToolGroupName}
          onPackageNamesChange={changeToolPackageNames}
          onScriptChange={changeToolScript}
          onInputSchemaChange={setToolInputSchema}
          onTimeoutChange={setToolTimeout}
          onStatusChange={setToolStatus}
          onTestCasesChange={setToolTestCases}
          onAddTestCase={addToolTestCase}
          onUpdateTestCase={updateToolTestCase}
          onDeleteTestCase={deleteToolTestCase}
          onValidateScript={validateToolScriptDraft}
          onAiAssistTargetChange={setToolAiTarget}
          onAiAssistInstructionChange={setToolAiInstruction}
          onAiAssist={runToolAuthoringAssist}
          onApplyAiAssist={applyToolAiSuggestion}
          onConfirmAiAssist={confirmToolAiSuggestion}
          onCancelAiAssist={cancelToolAiSuggestion}
          onSave={saveTool}
          onRunTestCase={runToolTestCase}
          onRunAllTests={runAllToolTestCases}
          onDelete={deleteTool}
          onToggleStatus={toggleToolStatus}
        />
      ) : null}
      {activeAdminTab === "models" ? <ModelProfilePanel /> : null}
      {activeAdminTab === "settings" ? <AdminRuntimeSettingsPanel /> : null}
      {activeAdminTab === "guides" ? <AdminHelpGuidesPanel /> : null}
      {activeAdminTab === "agents" ? (
        <AdminAgentsPanel
          adminAgents={adminAgents}
          officialAgents={officialAgents}
          tools={tools}
          selectedAgentId={selectedAdminAgentId}
          name={adminAgentName}
          description={adminAgentDescription}
          prompt={adminAgentPrompt}
          modelProvider={adminAgentModelProvider}
          modelName={adminAgentModelName}
          temperature={adminAgentTemperature}
          maxTokens={adminAgentMaxTokens}
          toolIds={adminAgentToolIds}
          testAgentId={testAgentId}
          testInput={testInput}
          testOutput={testOutput}
          testing={testing}
          onNew={newAdminAgentDraft}
          onSelect={setSelectedAdminAgentId}
          onNameChange={setAdminAgentName}
          onDescriptionChange={setAdminAgentDescription}
          onPromptChange={setAdminAgentPrompt}
          onModelProviderChange={setAdminAgentModelProvider}
          onModelNameChange={setAdminAgentModelName}
          onTemperatureChange={setAdminAgentTemperature}
          onMaxTokensChange={setAdminAgentMaxTokens}
          onToolIdsChange={setAdminAgentToolIds}
          onTestAgentChange={setTestAgentId}
          onTestInputChange={setTestInput}
          onSave={saveAdminAgent}
          onOpenStudioDraft={openStudioDraft}
          onDisable={disableOfficial}
          onReactivate={reactivateOfficial}
          onArchive={archiveAdminAgent}
          onRunTest={runOfficialTest}
          openingDraftAgentId={openingDraftAgentId}
          disablingAgentId={disablingAgentId}
          reactivatingAgentId={reactivatingAgentId}
        />
      ) : null}
      {activeAdminTab === "catalog" ? (
        <AdminAgentCatalogPanel
          adminAgents={adminAgents}
          officialAgents={officialAgents}
          testingAgentId={testingAgentId}
          disablingAgentId={disablingAgentId}
          reactivatingAgentId={reactivatingAgentId}
          testResults={catalogTestResults}
          canRunTest={Boolean(testInput.trim())}
          onRunTest={runCatalogAgentTest}
          onDisable={disableOfficial}
          onReactivate={reactivateOfficial}
        />
      ) : null}
      {activeAdminTab === "publish" ? (
        <AdminPublishReviewPanel
          requests={publishRequests}
          selectedId={selectedId}
          detail={detail}
          reviewVersion={reviewVersion}
          onSelect={setSelectedId}
          onReview={review}
        />
      ) : null}
    </section>
  );
}
function toolValidationFailure(message: string): ToolScriptValidationResult {
  return {
    ok: false,
    message: "코드 검사를 실행하지 못했습니다.",
    error: message,
    details: {
      language: "python",
      diagnostics: [
        {
          severity: "error",
          source: "network",
          code: "validate.unavailable",
          message,
        },
      ],
    },
  };
}
