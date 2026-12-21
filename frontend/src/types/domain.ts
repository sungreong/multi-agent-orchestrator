export type User = {
  id: string;
  email: string;
  display_name: string;
  role: "user" | "operator" | "admin";
  status: "active" | "inactive";
  auth_provider: string;
  department?: string | null;
  created_by_user_id?: string | null;
  updated_by_user_id?: string | null;
  last_login_at?: string | null;
  deactivated_at?: string | null;
  deactivated_by_user_id?: string | null;
  deactivation_reason: string;
  created_at: string;
  updated_at: string;
};

export type SignupRequest = {
  id: string;
  email: string;
  display_name: string;
  requested_role: "user" | "operator" | "admin";
  status: "pending" | "approved" | "rejected";
  department?: string | null;
  reviewed_by_user_id?: string | null;
  approved_user_id?: string | null;
  review_comment: string;
  created_at: string;
  updated_at: string;
  reviewed_at?: string | null;
};

export type AgentVersion = {
  id: string;
  agent_id: string;
  version_number: number;
  lifecycle_status: string;
  system_prompt: string;
  system_prompt_ref_id?: string | null;
  system_prompt_path: string;
  model_provider: string;
  model_name: string;
  temperature: number;
  max_output_tokens: number;
  runtime_config_json: Record<string, unknown>;
  example_questions: string[];
  created_at?: string;
  updated_at?: string;
  prompt_assets: PromptAsset[];
  tools: ToolSummary[];
};

export type PromptAsset = {
  document_meta?: { version_tag?: string; keywords?: string[]; registered_at?: string; modified_at?: string };
  id: string;
  file_name: string;
  file_type: string;
  source_type: "file" | "text";
  usage_mode: "prompt_context" | "rag" | "system_prompt";
  content_text: string;
  content_ref_id?: string | null;
  content_path: string;
  file_size: number;
  checksum: string;
  sort_order: number;
  created_at: string;
};

export type RagSearchMatch = {
  prompt_asset_id: string;
  file_name: string;
  chunk_index: number;
  score: number;
  content: string;
  start_line?: number;
  end_line?: number;
  heading_path?: string[];
  matched_keywords?: string[];
  matched_lines?: Array<{ line: number; text: string }>;
  content_truncated?: boolean;
};

export type RagReference = RagSearchMatch & {
  reference_type?: "rag" | "grep" | string;
  agent_id?: string;
  agent_version_id?: string;
  agent_name?: string;
  tool_id?: string;
  tool_name?: string;
  tool_type?: string;
  query?: string;
};

export type RagSearchResponse = {
  agent_id: string;
  version_id: string;
  query: string;
  top_k: number;
  matches: RagSearchMatch[];
};

export type GrepSearchMatch = {
  prompt_asset_id: string;
  file_name: string;
  file_path: string;
  start_line: number;
  end_line: number;
  heading_path: string[];
  matched_lines: Array<{ line: number; text: string }>;
  matched_keywords: string[];
  excerpt: string;
};

export type GrepSearchResponse = {
  next_offset?: number | null;
  agent_id: string;
  version_id: string;
  query: string;
  keywords: string[];
  matches: GrepSearchMatch[];
};

export type Agent = {
  id: string;
  owner_user_id: string;
  name: string;
  short_description: string;
  long_description: string;
  visibility: string;
  status: string;
  current_published_version_id?: string | null;
  versions: AgentVersion[];
};

export type AgentCard = {
  agent_id: string;
  version_id: string;
  name: string;
  short_description: string;
  long_description: string;
  creator_department?: string | null;
  version_number: number;
  model_name: string;
  usage_count: number;
  published_at?: string | null;
  source?: "hub" | "mine" | null;
  lifecycle_status?: string | null;
  visibility?: string | null;
  status?: string | null;
};

export type CompiledPromptPreview = {
  agent_id: string;
  version_id: string;
  compiled_prompt: string;
  character_count: number;
  prompt_asset_count: number;
};

export type ToolExecutionStrategy = "sandbox" | "host_context" | "hybrid";

export type ToolSummary = {
  id: string;
  name: string;
  description: string;
  tool_type: string;
  execution_strategy: ToolExecutionStrategy;
  group_name: string;
  status: "active" | "inactive" | "deleted";
  version_number: number;
  timeout_seconds: number;
  package_names: string[];
};

export type ToolTestCase = {
  id: string;
  name: string;
  input_message: string;
  payload: Record<string, unknown>;
};

export type Tool = ToolSummary & {
  script_code: string;
  input_schema_json: Record<string, unknown>;
  test_cases_json: ToolTestCase[];
  created_by_user_id: string;
  updated_by_user_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type ModelProfile = {
  id: string;
  model_type: "chat" | "embedding";
  name: string;
  provider: "fake" | "openai" | "anthropic" | "gemini" | "openai-compatible" | "vllm";
  model_name: string;
  base_url: string;
  api_key_env_name: string;
  has_api_key: boolean;
  status: "active" | "inactive" | "deleted";
  is_active: boolean;
  temperature?: number | null;
  max_output_tokens?: number | null;
  rag_chunk_chars?: number | null;
  rag_chunk_overlap_chars?: number | null;
  rag_top_k?: number | null;
  created_by_user_id: string;
  updated_by_user_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type ModelProfileOption = {
  id: string;
  model_type: ModelProfile["model_type"];
  name: string;
  provider: ModelProfile["provider"];
  model_name: string;
  is_active: boolean;
  temperature?: number | null;
  max_output_tokens?: number | null;
  rag_chunk_chars?: number | null;
  rag_chunk_overlap_chars?: number | null;
  rag_top_k?: number | null;
};

export type RuntimeSettings = {
  max_selected_agents: number;
  chat_history_turns: number;
  max_prompt_chars: number;
  max_prompt_assets_per_agent: number;
  max_rag_assets_per_agent: number;
  max_prompt_asset_chars: number;
  max_prompt_asset_bytes: number;
  prompt_asset_allowed_extensions: string;
  prompt_asset_parse_mode: "plain_text" | "compact_whitespace" | "markdown_sections";
  max_tools_per_agent: number;
  max_tool_script_chars: number;
  max_tool_output_chars: number;
  tool_execution_backend: "local" | "opensandbox";
  tool_test_execution_backend: "local" | "opensandbox";
  opensandbox_tool_image: string;
  opensandbox_cpu: string;
  opensandbox_memory: string;
  opensandbox_timeout_pad_seconds: number;
  opensandbox_network_policy: "deny_all" | "allow_configured";
  rag_chunk_chars: number;
  rag_chunk_overlap_chars: number;
  rag_top_k: number;
  rag_max_chunks_per_asset: number;
  rag_max_chunks_per_version: number;
  rag_search_max_asset_filters: number;
  rag_embedding_dimensions: number;
  agent_loop_mode: "legacy" | "canary" | "all";
  agent_loop_canary_agent_version_ids: string[];
  agent_loop_recursion_limit: number;
  agent_loop_max_tool_calls: number;
};

export type HelpGuide = {
  guide_key: string;
  surface: string;
  category: string;
  title: string;
  body: string;
  examples_json: string[];
  status: "active" | "inactive";
  updated_by_user_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type AgentDbRow = {
  id: string;
  owner_user_id: string;
  name: string;
  visibility: string;
  status: string;
  current_published_version_id?: string | null;
  versions: Array<{
    id: string;
    version_number: number;
    lifecycle_status: string;
    model_provider: string;
    model_name: string;
    temperature: number;
    max_output_tokens: number;
    system_prompt_ref_id?: string | null;
    system_prompt_path: string;
    system_prompt_preview: string;
    prompt_assets: Array<{
      id: string;
      file_name: string;
      file_type: string;
      source_type: string;
      usage_mode: string;
      content_ref_id?: string | null;
      content_path: string;
      content_preview: string;
      file_size: number;
      sort_order: number;
    }>;
    tools: Array<{
      tool_id: string;
      name: string;
      status: string;
      sort_order: number;
    }>;
  }>;
};

export type PublishRequest = {
  id: string;
  agent_id: string;
  agent_version_id: string;
  status: string;
  requested_by: string;
  reviewed_by?: string | null;
  review_comment: string;
  created_at: string;
  reviewed_at?: string | null;
};

export type GuardrailReport = {
  id: string;
  target_type: string;
  target_id: string;
  risk_level: string;
  is_blocking: boolean;
  checks_json: Array<Record<string, unknown>>;
  created_at: string;
};

export type PublishRequestDetail = {
  request: PublishRequest;
  agent: Agent;
  guardrail_reports: GuardrailReport[];
};

export type ChatSession = {
  id: string;
  owner_user_id: string;
  title: string;
  selected_agents: AgentCard[];
  created_at: string;
  updated_at: string;
};

export type ChatSessionAgentNotice = {
  type: "updated" | "removed" | string;
  agent_id?: string | null;
  previous_version_id?: string | null;
  current_version_id?: string | null;
  name: string;
  message: string;
};

export type ChatSessionAgentsResponse = {
  selected_agents: AgentCard[];
  notices: ChatSessionAgentNotice[];
};

export type ChatMessage = {
  id: string;
  session_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  run_id?: string | null;
  metadata_json: Record<string, unknown>;
  rag_references: RagReference[];
  created_at: string;
};

export type AgentRunStep = {
  id: string;
  run_id: string;
  step_type: string;
  agent_version_id?: string | null;
  status: string;
  input_preview: string;
  output_text: string;
  metadata_json: Record<string, unknown>;
  latency_ms: number;
  error_code?: string | null;
  error_message?: string | null;
  created_at: string;
};

export type AgentRunAgentTrace = {
  id: string;
  run_id: string;
  agent_version_id: string;
  selected_by_user: boolean;
  routed: boolean;
  execution_order: number;
  status: string;
  snapshot_json: Record<string, unknown>;
};

export type RunTrace = {
  run: {
    id: string;
    status: string;
    input_message: string;
    final_answer: string;
    execution_mode: string;
  };
  agents: AgentRunAgentTrace[];
  steps: AgentRunStep[];
};

export type AuditLog = {
  id: string;
  actor_user_id?: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  request_id: string;
  metadata_json: Record<string, unknown>;
  created_at: string;
};

export type AdminRunAgent = {
  agent_id: string;
  agent_version_id: string;
  agent_name: string;
  execution_order: number;
  status: string;
  snapshot_json: Record<string, unknown>;
};

export type AdminRun = {
  id: string;
  user_id: string;
  status: string;
  input_preview: string;
  execution_mode: string;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  latency_ms: number;
  agents: AdminRunAgent[];
};

export type AgentUsage = {
  agent_id: string;
  agent_name: string;
  visibility: string;
  status: string;
  total_runs: number;
  completed_runs: number;
  failed_runs: number;
  blocked_runs: number;
  avg_latency_ms: number;
  last_run_at?: string | null;
};

export type AgentUsageBucket = {
  bucket_start: string;
  agent_id: string;
  agent_name: string;
  run_count: number;
  completed_count: number;
  failed_count: number;
  blocked_count: number;
};

export type AdminDashboard = {
  summary: {
    since_days: number;
    total_runs: number;
    completed_runs: number;
    failed_runs: number;
    blocked_runs: number;
    running_runs: number;
    active_users: number;
    published_agents: number;
    active_tools: number;
    pending_publish_requests: number;
    audit_events: number;
  };
  agent_usage: AgentUsage[];
  buckets: AgentUsageBucket[];
  recent_runs: AdminRun[];
  audit_logs: AuditLog[];
};
