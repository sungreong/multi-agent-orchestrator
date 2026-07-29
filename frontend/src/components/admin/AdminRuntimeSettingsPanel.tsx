import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileText,
  MessageSquare,
  PlayCircle,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getAdminRuntimeSettings, smokeTestToolExecutionBackend, updateAdminRuntimeSettings } from "../../api/endpoints";
import type { AdminToolTestResult } from "../../api/endpoints";
import { useSelectedAgentsStore } from "../../stores/selectedAgentsStore";
import { useToastStore } from "../../stores/toastStore";
import type { RuntimeSettings } from "../../types/domain";
import { Field } from "./AdminUi";

type SettingDraft = Omit<RuntimeSettings, "rag_embedding_dimensions">;
type NumberSettingKey = {
  [Key in keyof SettingDraft]: SettingDraft[Key] extends number ? Key : never;
}[keyof SettingDraft];
type TextSettingKey =
  | "prompt_asset_allowed_extensions"
  | "prompt_asset_parse_mode"
  | "agent_loop_mode"
  | "tool_execution_backend"
  | "tool_test_execution_backend"
  | "opensandbox_tool_image"
  | "opensandbox_cpu"
  | "opensandbox_memory"
  | "opensandbox_network_policy";
type SettingsTabId = "chat" | "documents" | "tools";

type NumberField = {
  key: NumberSettingKey;
  label: string;
  min: number;
  max: number;
  step?: number;
  helper?: string;
};

const SETTINGS_TABS: Array<{
  id: SettingsTabId;
  title: string;
  subtitle: string;
  icon: LucideIcon;
  fields: NumberField[];
}> = [
  {
    id: "chat",
    title: "채팅/프롬프트",
    subtitle: "사용자 대화와 시스템 프롬프트 길이 정책",
    icon: MessageSquare,
    fields: [
      { key: "max_selected_agents", label: "동시 선택 에이전트", min: 1, max: 20, helper: "한 대화에서 동시에 고를 수 있는 에이전트 수" },
      { key: "chat_history_turns", label: "대화 이력 턴", min: 0, max: 50, helper: "답변 생성 시 참고하는 최근 대화 범위" },
      { key: "max_prompt_chars", label: "시스템 프롬프트 글자 수", min: 100, max: 100000, step: 1000, helper: "에이전트 지시문 최대 길이" },
    ],
  },
  {
    id: "documents",
    title: "문서/RAG",
    subtitle: "문서 수, 업로드 용량, 파싱, 색인 청크 정책",
    icon: FileText,
    fields: [
      { key: "max_prompt_assets_per_agent", label: "에이전트별 문서", min: 0, max: 100, helper: "프롬프트/RAG 문서 전체 수" },
      { key: "max_rag_assets_per_agent", label: "에이전트별 RAG 문서", min: 0, max: 100, helper: "검색 색인에 포함할 수 있는 문서 수" },
      { key: "max_prompt_asset_chars", label: "문서 글자 수", min: 100, max: 500000, step: 1000, helper: "문서 1개당 저장 가능한 본문 길이" },
      { key: "max_prompt_asset_bytes", label: "업로드 바이트", min: 1000, max: 10000000, step: 10000, helper: "업로드 파일 크기 제한" },
      { key: "rag_chunk_chars", label: "Chunk size", min: 200, max: 8000, step: 100, helper: "검색 색인 청크 크기" },
      { key: "rag_chunk_overlap_chars", label: "Chunk overlap", min: 0, max: 4000, step: 20, helper: "청크 사이에 겹쳐 보존할 문맥" },
      { key: "rag_top_k", label: "검색 top-k", min: 1, max: 20, helper: "기본 검색 결과 청크 수" },
      { key: "rag_max_chunks_per_asset", label: "문서별 최대 chunk", min: 1, max: 5000, step: 10, helper: "문서 하나가 만들 수 있는 청크 상한" },
      { key: "rag_max_chunks_per_version", label: "버전별 최대 chunk", min: 1, max: 20000, step: 50, helper: "에이전트 버전 전체 청크 예산" },
      { key: "rag_search_max_asset_filters", label: "검색 문서 필터", min: 1, max: 500, helper: "검색 시 한 번에 좁힐 수 있는 문서 수" },
    ],
  },
  {
    id: "tools",
    title: "Tools",
    subtitle: "도구 연결 수와 실행 입출력 제한",
    icon: Wrench,
    fields: [
      { key: "max_tools_per_agent", label: "에이전트별 Tool", min: 1, max: 20, helper: "하나의 에이전트에 연결할 수 있는 툴 수" },
      { key: "max_tool_script_chars", label: "스크립트 글자 수", min: 100, max: 100000, step: 500, helper: "관리자가 등록하는 Python 스크립트 길이" },
      { key: "max_tool_output_chars", label: "출력 글자 수", min: 100, max: 100000, step: 500, helper: "툴 실행 결과를 보존할 최대 길이" },
      { key: "agent_loop_recursion_limit", label: "Agent loop 단계", min: 1, max: 25, helper: "create_agent 호출 루프의 최대 step 수" },
      { key: "agent_loop_max_tool_calls", label: "Tool 호출 수", min: 0, max: 50, helper: "한 에이전트 응답에서 허용할 최대 Tool call" },
      { key: "opensandbox_timeout_pad_seconds", label: "Sandbox 여유 시간", min: 0, max: 120, helper: "Tool timeout 이후 sandbox 정리를 기다리는 추가 시간" },
    ],
  },
];

const PARSE_MODE_LABELS: Record<RuntimeSettings["prompt_asset_parse_mode"], string> = {
  plain_text: "원문 유지",
  compact_whitespace: "공백 정리",
  markdown_sections: "Markdown 섹션",
};

export function AdminRuntimeSettingsPanel() {
  const queryClient = useQueryClient();
  const showToast = useToastStore((state) => state.show);
  const setMaxSelectedAgents = useSelectedAgentsStore((state) => state.setMaxSelectedAgents);
  const { data: settings, isLoading } = useQuery({
    queryKey: ["admin-runtime-settings"],
    queryFn: getAdminRuntimeSettings,
  });
  const [activeTab, setActiveTab] = useState<SettingsTabId>("documents");
  const [draft, setDraft] = useState<SettingDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [smokeRunning, setSmokeRunning] = useState(false);
  const [smokeResult, setSmokeResult] = useState<AdminToolTestResult | null>(null);

  useEffect(() => {
    if (!settings) return;
    const { rag_embedding_dimensions: _fixedDimensions, ...editable } = settings;
    setDraft(editable);
    setError("");
    setSmokeResult(null);
  }, [settings]);

  const changed = Boolean(
    settings &&
      draft &&
      Object.entries(draft).some(([key, value]) => settings[key as keyof RuntimeSettings] !== value),
  );

  function updateNumberField(key: NumberSettingKey, value: string) {
    const parsed = Number(value);
    setDraft((current) => (current ? { ...current, [key]: Number.isFinite(parsed) ? parsed : 0 } : current));
    setError("");
  }

  function updateTextField(key: TextSettingKey, value: string) {
    setDraft((current) => (current ? { ...current, [key]: value as never } : current));
    setError("");
  }

  function updateCanaryIds(value: string) {
    const ids = value
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter(Boolean);
    setDraft((current) => (current ? { ...current, agent_loop_canary_agent_version_ids: ids } : current));
    setError("");
  }

  async function save() {
    if (!draft || saving) return;
    const validationError = validateDraft(draft);
    if (validationError) {
      setError(validationError);
      return;
    }
    setSaving(true);
    try {
      const saved = await updateAdminRuntimeSettings(draft);
      setMaxSelectedAgents(saved.max_selected_agents);
      await queryClient.invalidateQueries({ queryKey: ["admin-runtime-settings"] });
      await queryClient.invalidateQueries({ queryKey: ["runtime-settings"] });
      showToast({ kind: "success", title: "운영 설정 저장됨" });
    } catch (saveError) {
      showToast({
        kind: "error",
        title: "설정 저장 실패",
        message: saveError instanceof Error ? saveError.message : "잠시 후 다시 시도하세요.",
        durationMs: 7000,
      });
    } finally {
      setSaving(false);
    }
  }

  async function runToolBackendSmokeTest() {
    if (!draft || smokeRunning) return;
    setSmokeRunning(true);
    setSmokeResult(null);
    try {
      const result = await smokeTestToolExecutionBackend({
        execution_backend: draft.tool_test_execution_backend,
        opensandbox_tool_image: draft.opensandbox_tool_image,
        opensandbox_cpu: draft.opensandbox_cpu,
        opensandbox_memory: draft.opensandbox_memory,
        opensandbox_timeout_pad_seconds: draft.opensandbox_timeout_pad_seconds,
        opensandbox_network_policy: draft.opensandbox_network_policy,
      });
      setSmokeResult(result);
      showToast({
        kind: result.ok ? "success" : "warning",
        title: result.ok ? "Sandbox 연결 확인됨" : "Sandbox 연결 확인 실패",
        message: result.ok ? `${result.execution_backend} · ${result.elapsed_ms}ms` : result.error || "실행 결과를 확인하세요.",
        durationMs: 6000,
      });
    } catch (smokeError) {
      const failure: AdminToolTestResult = {
        ok: false,
        output_text: "",
        result: null,
        error: smokeError instanceof Error ? smokeError.message : "Sandbox 연결 테스트에 실패했습니다.",
        elapsed_ms: 0,
        execution_backend: draft.tool_test_execution_backend,
        runtime_metadata: {},
      };
      setSmokeResult(failure);
      showToast({
        kind: "error",
        title: "Sandbox 연결 테스트 실패",
        message: failure.error,
        durationMs: 7000,
      });
    } finally {
      setSmokeRunning(false);
    }
  }

  function resetDraft() {
    if (!settings || saving) return;
    const { rag_embedding_dimensions: _fixedDimensions, ...editable } = settings;
    setDraft(editable);
    setError("");
    setSmokeResult(null);
  }

  if (isLoading || !draft || !settings) {
    return <div className="panel p-4 text-sm text-slate-500">운영 설정을 불러오는 중...</div>;
  }

  const active = SETTINGS_TABS.find((item) => item.id === activeTab) ?? SETTINGS_TABS[1];
  const changedCount = Object.entries(draft).filter(([key, value]) => settings[key as keyof RuntimeSettings] !== value).length;
  const validationError = validateDraft(draft);
  const statusMessage = error || validationError;
  const SummaryIcon = active.icon;

  return (
    <div className="grid gap-4">
      <section className="overflow-hidden border border-slate-200 bg-white" style={{ borderRadius: 8 }}>
        <div className="grid gap-0 divide-y divide-slate-100 md:grid-cols-4 md:divide-x md:divide-y-0">
          <PolicyMetric
            icon={MessageSquare}
            label="대화"
            value={draft.max_selected_agents}
            detail={`${draft.chat_history_turns}턴 기억`}
            tone="sky"
          />
          <PolicyMetric
            icon={FileText}
            label="문서"
            value={draft.max_prompt_assets_per_agent}
            detail={`${draft.max_rag_assets_per_agent} RAG`}
            tone="emerald"
          />
          <PolicyMetric
            icon={Database}
            label="색인"
            value={draft.rag_chunk_chars}
            detail={`${draft.rag_chunk_overlap_chars} overlap`}
            tone="amber"
          />
          <PolicyMetric
            icon={Wrench}
            label="Tools"
            value={draft.max_tool_output_chars}
            detail={`${draft.max_tools_per_agent} tools/agent`}
            tone="slate"
          />
        </div>
      </section>

      <div className="grid gap-2 lg:grid-cols-3" role="tablist" aria-label="운영 설정 범주">
        {SETTINGS_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              className={`grid min-h-[4.25rem] grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-3 border px-4 py-3 text-left transition-colors ${
                isActive
                  ? "border-slate-950 bg-slate-950 text-white"
                  : "border-slate-200 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50"
              }`}
              style={{ borderRadius: 8 }}
              onClick={() => setActiveTab(tab.id)}
            >
              <span
                className={`flex h-9 w-9 items-center justify-center border ${
                  isActive ? "border-white/20 bg-white/10 text-white" : "border-slate-200 bg-slate-50 text-slate-600"
                }`}
                style={{ borderRadius: 8 }}
              >
                <Icon size={17} />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold">{tab.title}</span>
                <span className={`mt-0.5 block truncate text-xs ${isActive ? "text-slate-200" : "text-slate-500"}`}>{tab.subtitle}</span>
              </span>
            </button>
          );
        })}
      </div>

      <section className="overflow-hidden border border-slate-200 bg-white" style={{ borderRadius: 8 }}>
        <header className="grid gap-4 border-b border-slate-200 bg-slate-50 px-4 py-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-slate-200 bg-white text-slate-700" style={{ borderRadius: 8 }}>
              <SummaryIcon size={18} />
            </span>
            <div className="min-w-0">
              <h3 className="font-semibold text-slate-950">{active.title}</h3>
              <div className="mt-1 text-sm text-slate-500">{active.subtitle}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill icon={Database} label={`${settings.rag_embedding_dimensions} dim index`} />
            <StatusPill icon={changed ? AlertCircle : CheckCircle2} label={changed ? `${changedCount}개 변경` : "동기화됨"} tone={changed ? "amber" : "green"} />
          </div>
        </header>

        <div className="grid gap-4 p-4">
          {activeTab === "documents" ? (
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
              <SettingTextField
                label="허용 확장자"
                helper="쉼표로 구분합니다. 예: md,txt"
                value={draft.prompt_asset_allowed_extensions}
                onChange={(value) => updateTextField("prompt_asset_allowed_extensions", value)}
              />
              <Field label="파싱 방식">
                <select
                  className="select-input h-10 w-full text-sm font-medium text-slate-900"
                  value={draft.prompt_asset_parse_mode}
                  onChange={(event) => updateTextField("prompt_asset_parse_mode", event.target.value)}
                >
                  {Object.entries(PARSE_MODE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : null}

          {activeTab === "tools" ? (
            <div className="grid gap-3 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
              <ToolCallingModeCard
                draft={draft}
                onTextChange={updateTextField}
                onCanaryIdsChange={updateCanaryIds}
              />
              <ToolExecutionSettingsCard
                draft={draft}
                smokeRunning={smokeRunning}
                smokeResult={smokeResult}
                onTextChange={updateTextField}
                onSmokeTest={runToolBackendSmokeTest}
              />
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {active.fields.map((field) => (
              <NumberPolicyField
                key={field.key}
                field={field}
                value={draft[field.key]}
                onChange={(value) => updateNumberField(field.key, value)}
              />
            ))}
          </div>

          {activeTab === "documents" ? (
            <div className="grid gap-3 border-t border-slate-100 pt-4 text-xs text-slate-500 md:grid-cols-3">
              <PolicyReadout label="업로드 한도" value={formatBytes(draft.max_prompt_asset_bytes)} />
              <PolicyReadout label="Overlap 비율" value={`${Math.round((draft.rag_chunk_overlap_chars / draft.rag_chunk_chars) * 100)}%`} />
              <PolicyReadout label="파싱" value={PARSE_MODE_LABELS[draft.prompt_asset_parse_mode]} />
            </div>
          ) : null}
        </div>
      </section>

      <section className="border border-slate-200 bg-white px-4 py-3" style={{ borderRadius: 8 }}>
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="flex min-w-0 items-start gap-3">
            <span
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center border ${
                statusMessage ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"
              }`}
              style={{ borderRadius: 8 }}
            >
              {statusMessage ? <AlertCircle size={16} /> : <ShieldCheck size={16} />}
            </span>
            <div className="min-w-0">
              <div className="font-semibold text-slate-950">{changed ? `${changedCount}개 설정이 변경되었습니다` : "운영 설정이 최신 상태입니다"}</div>
              <div className={`mt-1 text-sm ${statusMessage ? "text-rose-600" : "text-slate-500"}`}>
                {statusMessage || `문서 정책 ${draft.prompt_asset_allowed_extensions} · ${PARSE_MODE_LABELS[draft.prompt_asset_parse_mode]}`}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <button className="button h-10" disabled={!changed || saving} onClick={resetDraft}>
              <RotateCcw size={15} /> 되돌리기
            </button>
            <button className="button button-primary h-10 min-w-32" disabled={!changed || saving || Boolean(validationError)} onClick={save}>
              <Save size={16} /> {saving ? "저장 중" : "저장"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function ToolCallingModeCard({
  draft,
  onTextChange,
  onCanaryIdsChange,
}: {
  draft: SettingDraft;
  onTextChange: (key: TextSettingKey, value: string) => void;
  onCanaryIdsChange: (value: string) => void;
}) {
  const mode = draft.agent_loop_mode;
  const schemaCalling = mode === "all" || mode === "canary";
  return (
    <section className="grid gap-3 border border-slate-200 bg-slate-50 p-4" style={{ borderRadius: 8 }}>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-slate-200 bg-white text-slate-700" style={{ borderRadius: 8 }}>
            <Wrench size={18} />
          </span>
          <div className="min-w-0">
            <h4 className="font-semibold text-slate-950">Tool 호출 방식</h4>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              일반적인 tool calling은 LangChain create_agent가 Tool schema를 보고 named args를 채우는 경로입니다.
            </p>
          </div>
        </div>
        <span
          className={`inline-flex h-8 items-center border px-2.5 text-xs font-semibold ${
            schemaCalling ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700"
          }`}
          style={{ borderRadius: 999 }}
        >
          {schemaCalling ? "schema args 활성" : "legacy payload"}
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-[12rem_minmax(0,1fr)]">
        <label className="grid gap-2 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
          <span className="block text-xs font-semibold uppercase tracking-normal text-slate-500">Agent loop mode</span>
          <select
            className="select-input h-10 w-full text-sm font-medium text-slate-900"
            value={draft.agent_loop_mode}
            onChange={(event) => onTextChange("agent_loop_mode", event.target.value)}
          >
            <option value="all">All agents</option>
            <option value="canary">Canary only</option>
            <option value="legacy">Legacy</option>
          </select>
        </label>
        <label className="grid gap-2 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
          <span className="block text-xs font-semibold uppercase tracking-normal text-slate-500">Canary version IDs</span>
          <input
            className="input h-10 w-full text-sm"
            value={draft.agent_loop_canary_agent_version_ids.join(", ")}
            onChange={(event) => onCanaryIdsChange(event.target.value)}
            placeholder="version-id-1, version-id-2"
          />
        </label>
      </div>

      <div className="grid gap-2 text-xs text-slate-600">
        <PolicyReadout label="현재 모드" value={toolCallingModeLabel(mode)} />
        <PolicyReadout label="모델 args" value={schemaCalling ? "StructuredTool schema 기반" : "기본 payload/input 기반"} />
        <PolicyReadout label="권장" value="다중 파라미터 Tool은 All agents 또는 Canary" />
      </div>
    </section>
  );
}

function ToolExecutionSettingsCard({
  draft,
  smokeRunning,
  smokeResult,
  onTextChange,
  onSmokeTest,
}: {
  draft: SettingDraft;
  smokeRunning: boolean;
  smokeResult: AdminToolTestResult | null;
  onTextChange: (key: TextSettingKey, value: string) => void;
  onSmokeTest: () => void;
}) {
  const actualBackendLabel = backendDisplayName(draft.tool_execution_backend);
  const testBackendLabel = backendDisplayName(draft.tool_test_execution_backend);
  const sandboxMetadata = smokeResult?.runtime_metadata ?? {};
  return (
    <section className="grid gap-4 border border-slate-200 bg-slate-50 p-4" style={{ borderRadius: 8 }}>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center border border-slate-200 bg-white text-slate-700" style={{ borderRadius: 8 }}>
            <Server size={18} />
          </span>
          <div className="min-w-0">
            <h4 className="font-semibold text-slate-950">Tool 실행 위치</h4>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              실제 대화와 Admin 테스트의 실행 backend를 분리합니다. OpenSandbox 선택 시 실패하면 local로 우회하지 않습니다.
            </p>
          </div>
        </div>
        <button className="button button-primary h-10" disabled={smokeRunning} onClick={onSmokeTest}>
          <PlayCircle size={16} /> {smokeRunning ? "확인 중" : "Sandbox 연결 테스트"}
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <BackendSelect
          label="실제 대화 backend"
          helper="사용자 대화 중 Python Tool 실행 위치"
          value={draft.tool_execution_backend}
          onChange={(value) => onTextChange("tool_execution_backend", value)}
        />
        <BackendSelect
          label="Admin 테스트 backend"
          helper="Tool 등록/테스트 화면에서 사용할 실행 위치"
          value={draft.tool_test_execution_backend}
          onChange={(value) => onTextChange("tool_test_execution_backend", value)}
        />
        <SettingTextField
          label="Sandbox image"
          helper="고정 Tool runtime 이미지"
          value={draft.opensandbox_tool_image}
          onChange={(value) => onTextChange("opensandbox_tool_image", value)}
        />
        <label className="grid gap-2 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
          <span className="block text-xs font-semibold uppercase tracking-normal text-slate-500">Network policy</span>
          <select
            className="select-input h-10 w-full text-sm font-medium text-slate-900"
            value={draft.opensandbox_network_policy}
            onChange={(event) => onTextChange("opensandbox_network_policy", event.target.value)}
          >
            <option value="deny_all">외부 네트워크 차단</option>
            <option value="allow_configured">서버 설정 사용</option>
          </select>
        </label>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <SettingTextField
          label="CPU"
          helper="예: 500m, 1"
          value={draft.opensandbox_cpu}
          onChange={(value) => onTextChange("opensandbox_cpu", value)}
        />
        <SettingTextField
          label="Memory"
          helper="예: 512Mi, 1Gi"
          value={draft.opensandbox_memory}
          onChange={(value) => onTextChange("opensandbox_memory", value)}
        />
      </div>

      <div className="grid gap-3 border-t border-slate-200 pt-3 text-xs text-slate-600 md:grid-cols-2 xl:grid-cols-4">
        <PolicyReadout label="실제 대화" value={actualBackendLabel} />
        <PolicyReadout label="Admin 테스트" value={testBackendLabel} />
        <PolicyReadout label="이미지" value={draft.opensandbox_tool_image} />
        <PolicyReadout label="네트워크" value={draft.opensandbox_network_policy === "deny_all" ? "외부 차단" : "서버 설정"} />
      </div>

      {smokeResult ? (
        <div
          className={`grid gap-2 border px-3 py-2 text-sm ${
            smokeResult.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
          style={{ borderRadius: 8 }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{smokeResult.ok ? "연결 테스트 성공" : "연결 테스트 실패"}</span>
            <span className="text-xs tabular-nums">{smokeResult.execution_backend} · {smokeResult.elapsed_ms}ms</span>
          </div>
          <div className="text-xs leading-5">
            {smokeResult.ok ? smokeResult.output_text || "정상 실행됨" : smokeResult.error || "실행 결과를 확인하세요."}
          </div>
          {Object.keys(sandboxMetadata).length ? (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {["image", "sandbox_id", "network_policy"].map((key) =>
                typeof sandboxMetadata[key] === "string" && sandboxMetadata[key] ? (
                  <span key={key} className="border border-current/20 bg-white/50 px-2 py-0.5 text-[11px]" style={{ borderRadius: 999 }}>
                    {key}: {String(sandboxMetadata[key])}
                  </span>
                ) : null,
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function backendDisplayName(value: RuntimeSettings["tool_execution_backend"]) {
  return value === "opensandbox" ? "OpenSandbox" : "Local";
}

function toolCallingModeLabel(value: RuntimeSettings["agent_loop_mode"]) {
  if (value === "all") return "모든 에이전트 schema tool calling";
  if (value === "canary") return "선택 버전만 schema tool calling";
  return "Legacy tool selection + default payload";
}

function BackendSelect({
  label,
  helper,
  value,
  onChange,
}: {
  label: string;
  helper: string;
  value: RuntimeSettings["tool_execution_backend"];
  onChange: (value: RuntimeSettings["tool_execution_backend"]) => void;
}) {
  return (
    <label className="grid gap-2 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
      <span className="min-w-0">
        <span className="block text-xs font-semibold uppercase tracking-normal text-slate-500">{label}</span>
        <span className="mt-1 block text-xs text-slate-500">{helper}</span>
      </span>
      <select className="select-input h-10 w-full text-sm font-medium text-slate-900" value={value} onChange={(event) => onChange(event.target.value as RuntimeSettings["tool_execution_backend"])}>
        <option value="local">Local subprocess</option>
        <option value="opensandbox">OpenSandbox</option>
      </select>
    </label>
  );
}

function validateDraft(draft: SettingDraft) {
  if (draft.rag_chunk_overlap_chars > Math.floor(draft.rag_chunk_chars / 2)) {
    return "Chunk overlap은 Chunk size의 절반 이하로 설정해야 합니다.";
  }
  if (draft.max_rag_assets_per_agent > draft.max_prompt_assets_per_agent) {
    return "RAG 문서 한도는 전체 문서 한도보다 클 수 없습니다.";
  }
  if (draft.rag_max_chunks_per_asset > draft.rag_max_chunks_per_version) {
    return "문서별 최대 chunk는 버전별 최대 chunk보다 클 수 없습니다.";
  }
  if (!draft.prompt_asset_allowed_extensions.trim()) {
    return "허용 확장자를 하나 이상 입력하세요.";
  }
  if ((draft.tool_execution_backend === "opensandbox" || draft.tool_test_execution_backend === "opensandbox") && !draft.opensandbox_tool_image.trim()) {
    return "OpenSandbox를 사용하려면 Sandbox image를 입력하세요.";
  }
  if (draft.agent_loop_mode === "canary" && draft.agent_loop_canary_agent_version_ids.length === 0) {
    return "Canary mode에서는 agent version ID를 하나 이상 입력하세요.";
  }
  return "";
}

function PolicyMetric({
  icon: Icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: number | string;
  detail: string;
  tone: "sky" | "emerald" | "amber" | "slate";
}) {
  const toneClass = {
    sky: "border-sky-100 bg-sky-50 text-sky-700",
    emerald: "border-emerald-100 bg-emerald-50 text-emerald-700",
    amber: "border-amber-100 bg-amber-50 text-amber-700",
    slate: "border-slate-200 bg-slate-50 text-slate-600",
  }[tone];
  return (
    <div className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-3 px-4 py-3">
      <span className={`flex h-9 w-9 items-center justify-center border ${toneClass}`} style={{ borderRadius: 8 }}>
        <Icon size={17} />
      </span>
      <span className="min-w-0">
        <span className="block text-xs font-semibold uppercase tracking-normal text-slate-500">{label}</span>
        <span className="mt-0.5 flex items-baseline gap-2">
          <span className="text-xl font-semibold tabular-nums text-slate-950">{value}</span>
          <span className="truncate text-xs text-slate-500">{detail}</span>
        </span>
      </span>
    </div>
  );
}

function StatusPill({
  icon: Icon,
  label,
  tone = "slate",
}: {
  icon: LucideIcon;
  label: string;
  tone?: "green" | "amber" | "slate";
}) {
  const toneClass =
    tone === "green"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : tone === "amber"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : "border-slate-200 bg-white text-slate-600";
  return (
    <span className={`inline-flex h-8 items-center gap-2 border px-2.5 text-xs font-medium ${toneClass}`} style={{ borderRadius: 999 }}>
      <Icon size={13} />
      {label}
    </span>
  );
}

function SettingTextField({
  label,
  helper,
  value,
  onChange,
}: {
  label: string;
  helper: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-2 border border-slate-200 bg-slate-50 p-3" style={{ borderRadius: 8 }}>
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-xs font-semibold uppercase tracking-normal text-slate-500">{label}</span>
          <span className="mt-1 block text-xs text-slate-500">{helper}</span>
        </span>
      </span>
      <input className="input h-10 bg-white font-medium text-slate-900" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function NumberPolicyField({
  field,
  value,
  onChange,
}: {
  field: NumberField;
  value: number;
  onChange: (value: string) => void;
}) {
  const boundedValue = Math.min(Math.max(value, field.min), field.max);
  const ratio = field.max === field.min ? 0 : ((boundedValue - field.min) / (field.max - field.min)) * 100;
  return (
    <label className="grid gap-3 border border-slate-200 bg-white p-3 transition-colors focus-within:border-slate-500" style={{ borderRadius: 8 }}>
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-xs font-semibold uppercase tracking-normal text-slate-500">{field.label}</span>
          {field.helper ? <span className="mt-1 block min-h-8 text-xs leading-4 text-slate-500">{field.helper}</span> : null}
        </span>
        <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium tabular-nums text-slate-600">
          {field.min}-{formatCompactNumber(field.max)}
        </span>
      </span>
      <input
        className="input h-10 bg-slate-50 font-semibold tabular-nums text-slate-950 focus:bg-white"
        type="number"
        min={field.min}
        max={field.max}
        step={field.step ?? 1}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="h-1.5 overflow-hidden bg-slate-100" style={{ borderRadius: 999 }}>
        <span className="block h-full bg-slate-800" style={{ width: `${Math.min(Math.max(ratio, 0), 100)}%` }} />
      </span>
    </label>
  );
}

function PolicyReadout({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border border-slate-200 bg-slate-50 px-3 py-2" style={{ borderRadius: 8 }}>
      <div>{label}</div>
      <div className="font-semibold text-slate-800">{value}</div>
    </div>
  );
}

function formatCompactNumber(value: number) {
  if (value >= 1000000) return `${value / 1000000}M`;
  if (value >= 1000) return `${value / 1000}k`;
  return String(value);
}

function formatBytes(value: number) {
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)} MB`;
  if (value >= 1000) return `${Math.round(value / 1000)} KB`;
  return `${value} B`;
}
