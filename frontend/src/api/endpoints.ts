import type { User as Account } from "../types/domain";
import { apiFetch } from "./client";
import type {
  Agent,
  AgentDbRow,
  AgentCard,
  AdminDashboard,
  AdminRun,
  AuditLog,
  ChatSession,
  ChatSessionAgentsResponse,
  ChatMessage,
  CompiledPromptPreview,
  GrepSearchResponse,
  HelpGuide,
  ModelProfile,
  ModelProfileOption,
  PromptAsset,
  PublishRequest,
  PublishRequestDetail,
  RagSearchResponse,
  RuntimeSettings,
  RunTrace,
  SignupRequest,
  Tool,
  ToolExecutionStrategy,
  ToolTestCase,
  ToolSummary,
  User,
} from "../types/domain";

function withQuery(path: string, params: Record<string, string | number | undefined | null>) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      search.set(key, String(value));
    }
  });
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export const listAssignees = () => apiFetch<Pick<Account, "id" | "display_name" | "role">[]>("/api/admin/assignees");

export async function mockLogin(role: Account["role"], email?: string) {
  return apiFetch<{ access_token: string; user: User }>("/api/auth/mock-login", {
    method: "POST",
    body: JSON.stringify({ role, email: email?.trim() || undefined }),
  });
}

export const createSignupRequest = (payload: {
  email: string;
  display_name: string;
  department?: string;
}) =>
  apiFetch<SignupRequest>("/api/auth/signup-requests", {
    method: "POST",
    body: JSON.stringify(payload),
  });

export const listHubAgents = () => apiFetch<AgentCard[]>("/api/hub/agents");
export const listMineAgents = () => apiFetch<Agent[]>("/api/agents/mine");
export const cloneAgent = (
  agentId: string,
  payload: {
    name?: string;
    source_version_id?: string;
    include_documents: boolean;
  },
) =>
  apiFetch<Agent>(`/api/agents/${agentId}/clone`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const createAgentDraftFromVersion = (
  agentId: string,
  payload: {
    source_version_id?: string;
  },
) =>
  apiFetch<Agent>(`/api/agents/${agentId}/draft-from-version`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const getCompiledPromptPreview = (agentId: string, versionId?: string) =>
  apiFetch<CompiledPromptPreview>(
    withQuery(`/api/agents/${agentId}/compiled-preview`, { version_id: versionId }),
  );
export const getRuntimeSettings = () => apiFetch<RuntimeSettings>("/api/settings/runtime");
export const getAdminRuntimeSettings = () => apiFetch<RuntimeSettings>("/api/admin/settings/runtime");
export const updateAdminRuntimeSettings = (payload: Partial<Omit<RuntimeSettings, "rag_embedding_dimensions">>) =>
  apiFetch<RuntimeSettings>("/api/admin/settings/runtime", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
export const updateAgentDraft = (
  agentId: string,
  payload: Partial<{
    name: string;
    short_description: string;
    long_description: string;
    system_prompt: string;
    model_provider: string;
    model_name: string;
    search_mode: string;
    temperature: number;
    max_output_tokens: number;
    tool_ids: string[];
    example_questions: string[];
  }>,
) =>
  apiFetch<Agent>(`/api/agents/${agentId}/draft`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
export const restoreAgentDraftFromVersion = (agentId: string, sourceVersionId: string) =>
  apiFetch<Agent>(`/api/agents/${agentId}/draft/restore`, {
    method: "POST",
    body: JSON.stringify({ source_version_id: sourceVersionId }),
  });
export const deleteAgent = (agentId: string) =>
  apiFetch<Agent>(`/api/agents/${agentId}`, {
    method: "DELETE",
  });
export const deletePromptAsset = (assetId: string, checksum?: string) =>
  apiFetch<{ message: string }>(`/api/prompt-assets/${assetId}`, {
    method: "DELETE",
    headers: checksum ? { "If-Match": `"${checksum}"` } : undefined,
  });
export const createTextPromptAsset = (
  agentId: string,
  payload: {
    title: string;
    labels?: { version_tag: string; keywords: string[] };
    content: string;
    file_type: "md" | "txt";
    usage_mode: "prompt_context" | "rag";
  },
) =>
  apiFetch<PromptAsset>(`/api/agents/${agentId}/prompt-assets/text`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const updatePromptAssetMode = (
  agentId: string,
  assetId: string,
  usageMode: "prompt_context" | "rag",
) =>
  apiFetch<PromptAsset>(`/api/agents/${agentId}/prompt-assets/${assetId}/mode`, {
    method: "PATCH",
    body: JSON.stringify({ usage_mode: usageMode }),
  });
export const usePromptAssetAsSystemPrompt = (agentId: string, assetId: string) =>
  apiFetch<Agent>(`/api/agents/${agentId}/prompt-assets/${assetId}/use-as-system-prompt`, {
    method: "POST",
  });
export const rebuildAgentRagIndex = (agentId: string) =>
  apiFetch<{ agent_id: string; version_id: string; chunk_count: number }>(
    `/api/agents/${agentId}/rag/reindex`,
    { method: "POST" },
  );
export const searchAgentRag = (
  agentId: string,
  payload: { query: string; version_id?: string; top_k?: number; prompt_asset_ids?: string[] },
) =>
  apiFetch<RagSearchResponse>(`/api/agents/${agentId}/rag/search`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const searchAgentGrep = (
  agentId: string,
  payload: {
    query: string;
    version_id?: string;
    prompt_asset_ids?: string[];
    context_mode?: "lines" | "paragraph" | "section";
    match_mode?: "any" | "all";
    context_lines?: number;
    max_results?: number;
    offset?: number;
  },
) =>
  apiFetch<GrepSearchResponse>(`/api/agents/${agentId}/grep/search`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const listTools = () => apiFetch<ToolSummary[]>("/api/tools");
export const listHelpGuides = () => apiFetch<HelpGuide[]>("/api/help-guides");
export const listAdminHelpGuides = () => apiFetch<HelpGuide[]>("/api/admin/help-guides");
export const updateAdminHelpGuide = (
  guideKey: string,
  payload: Partial<Pick<HelpGuide, "title" | "body" | "examples_json" | "status">>,
) =>
  apiFetch<HelpGuide>(`/api/admin/help-guides/${encodeURIComponent(guideKey)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
export const listAdminUsers = () => apiFetch<User[]>("/api/admin/users");
export const getAdminUser = (userId: string) => apiFetch<User>(`/api/admin/users/${userId}`);
export const deleteAdminUser = (userId: string) =>
  apiFetch<User>(`/api/admin/users/${userId}`, {
    method: "DELETE",
  });
export const requestAdminPasswordReset = (userId: string) =>
  apiFetch<{ user_id: string; message: string }>(`/api/admin/users/${userId}/password-reset`, {
    method: "POST",
  });
export const listAdminSignupRequests = (status?: SignupRequest["status"]) =>
  apiFetch<SignupRequest[]>(withQuery("/api/admin/signup-requests", { status }));
export const approveSignupRequest = (
  requestId: string,
  payload: {
    display_name?: string;
    role: Account["role"];
    department?: string | null;
    comment?: string;
  },
) =>
  apiFetch<SignupRequest>(`/api/admin/signup-requests/${requestId}/approve`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const rejectSignupRequest = (requestId: string, comment: string) =>
  apiFetch<SignupRequest>(`/api/admin/signup-requests/${requestId}/reject`, {
    method: "POST",
    body: JSON.stringify({ comment }),
  });
export const listAdminAgentDbRows = () => apiFetch<AgentDbRow[]>("/api/admin/agents/db-rows");
export const listAdminAgents = () => apiFetch<Agent[]>("/api/admin/agents");
export const getAdminAgent = (agentId: string) => apiFetch<Agent>(`/api/admin/agents/${agentId}`);
export const getAdminDashboard = (params: {
  since_days: number;
  bucket: "day" | "hour";
  agent_id?: string;
  status?: string;
}) => apiFetch<AdminDashboard>(withQuery("/api/admin/dashboard", params));
export const listAdminAuditLogs = (params: {
  since_days: number;
  action?: string;
  entity_type?: string;
  entity_id?: string;
  actor_user_id?: string;
  request_id?: string;
  limit?: number;
}) => apiFetch<AuditLog[]>(withQuery("/api/admin/audit-logs", params));
export const listAdminRuns = (params: {
  since_days: number;
  agent_id?: string;
  status?: string;
  user_id?: string;
  limit?: number;
}) => apiFetch<AdminRun[]>(withQuery("/api/admin/runs", params));
export const listAdminTools = () => apiFetch<Tool[]>("/api/admin/tools");
export const listModelProfiles = () => apiFetch<ModelProfile[]>("/api/admin/model-profiles");
export const listModelProfileOptions = (modelType: ModelProfile["model_type"] = "chat") =>
  apiFetch<ModelProfileOption[]>(withQuery("/api/model-profiles/options", { model_type: modelType }));
export type ModelProfilePayload = {
  model_type?: ModelProfile["model_type"];
  name: string;
  provider: ModelProfile["provider"];
  model_name: string;
  base_url?: string;
  api_key_env_name?: string;
  api_key_value?: string;
  status?: "active" | "inactive";
  is_active?: boolean;
  temperature?: number | null;
  max_output_tokens?: number | null;
  rag_chunk_chars?: number | null;
  rag_chunk_overlap_chars?: number | null;
  rag_top_k?: number | null;
};
export type ModelProfileTestResult = {
  ok: boolean;
  model_type: ModelProfile["model_type"];
  provider: ModelProfile["provider"];
  model_name: string;
  credential_source: string;
  elapsed_ms: number;
  output: string;
  error: string;
};
export const createModelProfile = (payload: ModelProfilePayload) =>
  apiFetch<ModelProfile>("/api/admin/model-profiles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const updateModelProfile = (
  profileId: string,
  payload: Partial<{
    model_type: ModelProfile["model_type"];
    name: string;
    provider: ModelProfile["provider"];
    model_name: string;
    base_url: string;
    api_key_env_name: string;
    api_key_value: string;
    status: "active" | "inactive";
    temperature: number | null;
    max_output_tokens: number | null;
    rag_chunk_chars: number | null;
    rag_chunk_overlap_chars: number | null;
    rag_top_k: number | null;
  }>,
) =>
  apiFetch<ModelProfile>(`/api/admin/model-profiles/${profileId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
export const activateModelProfile = (profileId: string) =>
  apiFetch<ModelProfile>(`/api/admin/model-profiles/${profileId}/activate`, {
    method: "POST",
  });
export const deleteModelProfile = (profileId: string) =>
  apiFetch<ModelProfile>(`/api/admin/model-profiles/${profileId}`, {
    method: "DELETE",
  });
export const testModelProfile = (payload: ModelProfilePayload & { profile_id?: string | null; input_message: string }) =>
  apiFetch<ModelProfileTestResult>("/api/admin/model-profiles/test", {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const getAdminTool = (toolId: string) => apiFetch<Tool>(`/api/admin/tools/${toolId}`);
export type ToolRuntimeInfo = {
  entrypoint: string;
  imports_allowed: boolean;
  packages: string[];
  package_options: string[];
  builtins: string[];
  forbidden_names: string[];
  constraints: string[];
  development_guide?: Array<{
    title: string;
    summary: string;
    items: string[];
  }>;
  sandbox_guide?: {
    current_backend?: string;
    target_backend?: string;
    contract?: string;
    rollout?: string[];
    references?: Array<{ label: string; url: string }>;
  };
  execution_strategies?: Array<{ id: ToolExecutionStrategy; label: string; summary: string }>;
  tool_type_options?: Array<{
    id: string;
    label: string;
    summary: string;
    allowed_strategies: ToolExecutionStrategy[];
    default_strategy: ToolExecutionStrategy;
  }>;
  package_status_options?: Array<{ id: string; label: string; summary: string }>;
  reference_url: string;
};
export type ToolPackageResolution = {
  name: string;
  status: "available" | "unavailable" | "selected_remote" | "missing_selection" | "unused_selection" | "blocked";
  reason: string;
};
export type ToolContractWarning = {
  code: string;
  message: string;
};
export type ToolScriptValidationResult = {
  ok: boolean;
  message: string;
  error: string;
  details: Record<string, unknown> & {
    language?: string;
    derived_schema?: Record<string, unknown>;
    package_resolution?: ToolPackageResolution[];
    contract_warnings?: ToolContractWarning[];
    diagnostics?: Array<{
      severity: "error" | "warning" | "info";
      source: string;
      code: string;
      message: string;
      line?: number | null;
      column?: number | null;
      end_line?: number | null;
      end_column?: number | null;
    }>;
  };
};
export type AdminToolTestResult = {
  ok: boolean;
  output_text: string;
  result: unknown;
  error: string;
  elapsed_ms: number;
  execution_backend: string;
  runtime_metadata: Record<string, unknown>;
};
export const getToolRuntimeInfo = () => apiFetch<ToolRuntimeInfo>("/api/admin/tools/runtime-info");
export const validateAdminToolScript = (scriptCode: string) =>
  apiFetch<ToolScriptValidationResult>("/api/admin/tools/validate-script", {
    method: "POST",
    body: JSON.stringify({ script_code: scriptCode }),
  });
export const validateAdminToolScriptWithPackages = (scriptCode: string, packageNames: string[]) =>
  apiFetch<ToolScriptValidationResult>("/api/admin/tools/validate-script", {
    method: "POST",
    body: JSON.stringify({ script_code: scriptCode, package_names: packageNames }),
  });
export const createAdminTool = (payload: {
  name: string;
  description: string;
  tool_type?: string;
  execution_strategy?: ToolExecutionStrategy | null;
  group_name?: string;
  script_code: string;
  input_schema_json?: Record<string, unknown>;
  package_names?: string[];
  test_cases_json?: ToolTestCase[];
  timeout_seconds: number;
  status: "active" | "inactive";
}) =>
  apiFetch<Tool>("/api/admin/tools", {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const updateAdminTool = (
  toolId: string,
  payload: Partial<{
    name: string;
    description: string;
    tool_type: string;
    execution_strategy: ToolExecutionStrategy | null;
    group_name: string;
    script_code: string;
    input_schema_json: Record<string, unknown>;
    package_names: string[];
    test_cases_json: ToolTestCase[];
    timeout_seconds: number;
    status: "active" | "inactive";
  }>,
) =>
  apiFetch<Tool>(`/api/admin/tools/${toolId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
export const deleteAdminTool = (toolId: string) =>
  apiFetch<Tool>(`/api/admin/tools/${toolId}`, {
    method: "DELETE",
  });
export const testAdminTool = (toolId: string, inputMessage: string, payload: Record<string, unknown> = {}) =>
  apiFetch<AdminToolTestResult>(
    `/api/admin/tools/${toolId}/test`,
    {
      method: "POST",
      body: JSON.stringify({ input_message: inputMessage, payload }),
    },
  );
export const getToolExecutionBackendHealth = () =>
  apiFetch<{
    ok: boolean;
    tool_execution_backend: string;
    tool_test_execution_backend: string;
    opensandbox_configured: boolean;
    opensandbox_tool_image: string;
    opensandbox_network_policy: string;
  }>("/api/admin/tools/execution-backend/health");
export const smokeTestToolExecutionBackend = (
  payload: Partial<
    Pick<
      RuntimeSettings,
      | "tool_test_execution_backend"
      | "opensandbox_tool_image"
      | "opensandbox_cpu"
      | "opensandbox_memory"
      | "opensandbox_timeout_pad_seconds"
      | "opensandbox_network_policy"
    >
  > & { execution_backend?: RuntimeSettings["tool_test_execution_backend"] },
) =>
  apiFetch<AdminToolTestResult>("/api/admin/tools/execution-backend/smoke-test", {
    method: "POST",
    body: JSON.stringify({
      execution_backend: payload.execution_backend ?? payload.tool_test_execution_backend,
      opensandbox_tool_image: payload.opensandbox_tool_image,
      opensandbox_cpu: payload.opensandbox_cpu,
      opensandbox_memory: payload.opensandbox_memory,
      opensandbox_timeout_pad_seconds: payload.opensandbox_timeout_pad_seconds,
      opensandbox_network_policy: payload.opensandbox_network_policy,
    }),
  });
export const assignAgentTools = (agentId: string, toolIds: string[]) =>
  apiFetch<Agent>(`/api/agents/${agentId}/tools`, {
    method: "PUT",
    body: JSON.stringify({ tool_ids: toolIds }),
  });
export const createAdminUser = (payload: {
  email: string;
  display_name: string;
  role: Account["role"];
  department?: string;
}) =>
  apiFetch<User>("/api/admin/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const updateAdminUser = (
  userId: string,
  payload: { display_name?: string; role?: Account["role"]; department?: string | null },
) =>
  apiFetch<User>(`/api/admin/users/${userId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
export const deactivateAdminUser = (userId: string, reason: string) =>
  apiFetch<User>(`/api/admin/users/${userId}/deactivate`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
export const reactivateAdminUser = (userId: string) =>
  apiFetch<User>(`/api/admin/users/${userId}/reactivate`, {
    method: "POST",
  });
export const listPublishRequests = () => apiFetch<PublishRequest[]>("/api/admin/publish-requests");
export const getPublishRequest = (id: string) =>
  apiFetch<PublishRequestDetail>(`/api/admin/publish-requests/${id}`);
export const approvePublishRequest = (id: string, comment: string) =>
  apiFetch<PublishRequest>(`/api/admin/publish-requests/${id}/approve`, {
    method: "POST",
    body: JSON.stringify({ comment }),
  });
export const rejectPublishRequest = (id: string, comment: string) =>
  apiFetch<PublishRequest>(`/api/admin/publish-requests/${id}/reject`, {
    method: "POST",
    body: JSON.stringify({ comment }),
  });
export const createOfficialAgent = (payload: {
  name: string;
  short_description: string;
  long_description: string;
  system_prompt: string;
  model_provider?: string;
  model_name?: string;
  temperature?: number;
  max_output_tokens?: number;
  tool_ids?: string[];
  example_questions?: string[];
}) =>
  apiFetch<Agent>("/api/admin/agents", {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const updateAdminAgent = (
  agentId: string,
  payload: Partial<{
    name: string;
    short_description: string;
    long_description: string;
    system_prompt: string;
    model_provider: string;
    model_name: string;
    temperature: number;
    max_output_tokens: number;
    tool_ids: string[];
    example_questions: string[];
  }>,
) =>
  apiFetch<Agent>(`/api/admin/agents/${agentId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
export const disableOfficialAgent = (agentId: string) =>
  apiFetch<Agent>(`/api/admin/agents/${agentId}/disable`, {
    method: "POST",
  });
export const reactivateOfficialAgent = (agentId: string) =>
  apiFetch<Agent>(`/api/admin/agents/${agentId}/reactivate`, {
    method: "POST",
  });
export const deleteAdminAgent = (agentId: string) =>
  apiFetch<Agent>(`/api/admin/agents/${agentId}`, {
    method: "DELETE",
  });
export const createChatSession = (title: string, signal?: AbortSignal) =>
  apiFetch<ChatSession>("/api/chat-sessions", {
    signal,
    method: "POST",
    body: JSON.stringify({ title }),
  });
export const listChatSessions = () => apiFetch<ChatSession[]>("/api/chat-sessions");
export const listChatMessages = (sessionId: string) =>
  apiFetch<ChatMessage[]>(`/api/chat-sessions/${sessionId}/messages`);
export const listChatSessionAgents = (sessionId: string) =>
  apiFetch<ChatSessionAgentsResponse>(`/api/chat-sessions/${sessionId}/agents`);
export const deleteChatSession = (sessionId: string) =>
  apiFetch<{ message: string }>(`/api/chat-sessions/${sessionId}`, {
    method: "DELETE",
  });
export const deleteChatSessions = (payload: { session_ids?: string[]; delete_all?: boolean }) =>
  apiFetch<{ message: string; deleted_count: number; deleted_session_ids: string[] }>("/api/chat-sessions/bulk-delete", {
    method: "POST",
    body: JSON.stringify(payload),
  });
export const getRunTrace = (runId: string) => apiFetch<RunTrace>(`/api/runs/${runId}/trace`);
