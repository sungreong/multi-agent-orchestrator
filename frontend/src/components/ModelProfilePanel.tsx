import {
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  Play,
  Plus,
  Power,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  activateModelProfile,
  createModelProfile,
  deleteModelProfile,
  getAdminRuntimeSettings,
  listModelProfiles,
  testModelProfile,
  type ModelProfilePayload,
  type ModelProfileTestResult,
  updateModelProfile,
} from "../api/endpoints";
import { EmptyState, Field, StatusBadge, statusTone } from "./admin/AdminUi";
import { PaginationControls } from "./PaginationControls";
import { usePagination } from "../hooks/usePagination";
import { useToastStore } from "../stores/toastStore";
import type { ModelProfile } from "../types/domain";

type ModelType = ModelProfile["model_type"];
type CredentialMode = "env" | "direct";

const PROVIDERS: ModelProfile["provider"][] = [
  "fake",
  "openai",
  "anthropic",
  "gemini",
  "openai-compatible",
  "vllm",
];
const DEFAULT_TEST_INPUT = "모델 연결 상태를 한 문장으로 확인해줘.";

const DEFAULTS: Record<ModelType, Record<ModelProfile["provider"], { model: string; baseUrl: string; keyEnv: string }>> = {
  chat: {
    fake: { model: "fake-deterministic", baseUrl: "", keyEnv: "" },
    openai: { model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY" },
    anthropic: {
      model: "claude-sonnet-4-20250514",
      baseUrl: "https://api.anthropic.com",
      keyEnv: "ANTHROPIC_API_KEY",
    },
    gemini: {
      model: "gemini-2.0-flash",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      keyEnv: "GEMINI_API_KEY",
    },
    "openai-compatible": {
      model: "provider-model",
      baseUrl: "",
      keyEnv: "OPENAI_COMPATIBLE_API_KEY",
    },
    vllm: {
      model: "llama-3.1-8b-instruct",
      baseUrl: "http://vllm:8000/v1",
      keyEnv: "OPENAI_COMPATIBLE_API_KEY",
    },
  },
  embedding: {
    fake: { model: "fake-embedding", baseUrl: "", keyEnv: "" },
    openai: { model: "text-embedding-3-small", baseUrl: "https://api.openai.com/v1", keyEnv: "OPENAI_API_KEY" },
    anthropic: { model: "provider-embedding-model", baseUrl: "", keyEnv: "ANTHROPIC_API_KEY" },
    gemini: {
      model: "text-embedding-004",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      keyEnv: "GEMINI_API_KEY",
    },
    "openai-compatible": {
      model: "provider-embedding-model",
      baseUrl: "",
      keyEnv: "OPENAI_COMPATIBLE_API_KEY",
    },
    vllm: {
      model: "embedding-model",
      baseUrl: "http://vllm:8000/v1",
      keyEnv: "OPENAI_COMPATIBLE_API_KEY",
    },
  },
};

export function ModelProfilePanel() {
  const queryClient = useQueryClient();
  const showToast = useToastStore((state) => state.show);
  const { data: profiles = [] } = useQuery({ queryKey: ["model-profiles"], queryFn: listModelProfiles });
  const { data: runtimeSettings } = useQuery({ queryKey: ["admin-runtime-settings"], queryFn: getAdminRuntimeSettings });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [modelType, setModelType] = useState<ModelType>("chat");
  const [name, setName] = useState("개발 FakeLLM");
  const [provider, setProvider] = useState<ModelProfile["provider"]>("fake");
  const [modelName, setModelName] = useState(DEFAULTS.chat.fake.model);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKeyEnvName, setApiKeyEnvName] = useState("");
  const [apiKeyValue, setApiKeyValue] = useState("");
  const [credentialMode, setCredentialMode] = useState<CredentialMode>("env");
  const [status, setStatus] = useState<"active" | "inactive">("active");
  const [temperature, setTemperature] = useState("0.2");
  const [maxTokens, setMaxTokens] = useState("800");
  const [ragChunkChars, setRagChunkChars] = useState("");
  const [ragChunkOverlapChars, setRagChunkOverlapChars] = useState("");
  const [ragTopK, setRagTopK] = useState("");
  const [formError, setFormError] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [testInput, setTestInput] = useState(DEFAULT_TEST_INPUT);
  const [testingModel, setTestingModel] = useState(false);
  const [testResult, setTestResult] = useState<ModelProfileTestResult | null>(null);
  const [profileQuery, setProfileQuery] = useState("");
  const [profileTypeFilter, setProfileTypeFilter] = useState<"" | ModelType>("");
  const [profileStatusFilter, setProfileStatusFilter] = useState<"" | "active" | "inactive">("");
  const selected = selectedId ? profiles.find((profile) => profile.id === selectedId) : null;
  const activeChatProfile = profiles.find((profile) => profile.model_type === "chat" && profile.is_active);
  const activeEmbeddingProfile = profiles.find((profile) => profile.model_type === "embedding" && profile.is_active);
  const activeCount = profiles.filter((profile) => profile.status === "active").length;
  const providerModelProfiles = profiles.filter(
    (profile) => profile.model_type === modelType && profile.provider === provider,
  );
  const selectedModelProfile =
    providerModelProfiles.find((profile) => profile.id === selectedId && profile.model_name === modelName) ??
    providerModelProfiles.find((profile) => profile.model_name === modelName);
  const modelPresetValue = selectedModelProfile?.id ?? "__custom__";
  const filteredProfiles = useMemo(() => {
    const normalizedQuery = profileQuery.trim().toLowerCase();
    return profiles.filter((profile) => {
      const matchesQuery =
        !normalizedQuery
        || [profile.name, profile.provider, profile.model_name, profile.api_key_env_name]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      const matchesType = !profileTypeFilter || profile.model_type === profileTypeFilter;
      const matchesStatus = !profileStatusFilter || profile.status === profileStatusFilter;
      return matchesQuery && matchesType && matchesStatus;
    });
  }, [profileQuery, profileStatusFilter, profileTypeFilter, profiles]);
  const profilePagination = usePagination(filteredProfiles, {
    initialPageSize: 10,
    resetKey: `${profileQuery.trim().toLowerCase()}|${profileTypeFilter}|${profileStatusFilter}|${profiles.length}`,
  });
  const pagedProfiles = profilePagination.pagedItems;

  useEffect(() => {
    if (!selected) return;
    setModelType(selected.model_type);
    setName(selected.name);
    setProvider(selected.provider);
    setModelName(selected.model_name);
    setBaseUrl(selected.base_url);
    setApiKeyEnvName(selected.api_key_env_name);
    setApiKeyValue("");
    setCredentialMode(selected.has_api_key && !selected.api_key_env_name ? "direct" : "env");
    setStatus(selected.status === "inactive" ? "inactive" : "active");
    setTemperature(selected.temperature == null ? "" : String(selected.temperature));
    setMaxTokens(selected.max_output_tokens == null ? "" : String(selected.max_output_tokens));
    setRagChunkChars(selected.rag_chunk_chars == null ? "" : String(selected.rag_chunk_chars));
    setRagChunkOverlapChars(selected.rag_chunk_overlap_chars == null ? "" : String(selected.rag_chunk_overlap_chars));
    setRagTopK(selected.rag_top_k == null ? "" : String(selected.rag_top_k));
    setFormError("");
  }, [selected?.id]);

  function newDraft(nextProvider: ModelProfile["provider"] = "fake", nextType: ModelType = modelType) {
    const defaults = DEFAULTS[nextType][nextProvider];
    setSelectedId(null);
    setModelType(nextType);
    setName(nextType === "embedding" ? `Embedding ${nextProvider}` : nextProvider === "fake" ? "개발 FakeLLM" : `Global ${nextProvider}`);
    setProvider(nextProvider);
    setModelName(defaults.model);
    setBaseUrl(defaults.baseUrl);
    setApiKeyEnvName(defaults.keyEnv);
    setApiKeyValue("");
    setCredentialMode("env");
    setStatus("active");
    setTemperature("0.2");
    setMaxTokens("800");
    setRagChunkChars(nextType === "embedding" ? String(runtimeSettings?.rag_chunk_chars ?? 1200) : "");
    setRagChunkOverlapChars(nextType === "embedding" ? String(runtimeSettings?.rag_chunk_overlap_chars ?? 160) : "");
    setRagTopK(nextType === "embedding" ? String(runtimeSettings?.rag_top_k ?? 4) : "");
    setFormError("");
    setTestResult(null);
  }

  function changeModelType(nextType: ModelType) {
    const profile = defaultProfileFor(nextType, provider);
    const defaults = DEFAULTS[nextType][provider];
    setModelType(nextType);
    setName(nextType === "embedding" ? `Embedding ${provider}` : `Global ${provider}`);
    if (profile) {
      applyModelPreset(profile);
    } else {
      setModelName(defaults.model);
      setBaseUrl(defaults.baseUrl);
      setApiKeyEnvName(defaults.keyEnv);
      if (nextType === "embedding") {
        setTemperature("");
        setMaxTokens("");
        setRagChunkChars(String(runtimeSettings?.rag_chunk_chars ?? 1200));
        setRagChunkOverlapChars(String(runtimeSettings?.rag_chunk_overlap_chars ?? 160));
        setRagTopK(String(runtimeSettings?.rag_top_k ?? 4));
      } else {
        setTemperature("0.2");
        setMaxTokens("800");
        setRagChunkChars("");
        setRagChunkOverlapChars("");
        setRagTopK("");
      }
    }
    setApiKeyValue("");
    setCredentialMode("env");
    setFormError("");
  }

  function changeProvider(nextProvider: ModelProfile["provider"]) {
    const profile = defaultProfileFor(modelType, nextProvider);
    const defaults = DEFAULTS[modelType][nextProvider];
    setProvider(nextProvider);
    if (!selectedId) {
      setName(modelType === "embedding" ? `Embedding ${nextProvider}` : nextProvider === "fake" ? "개발 FakeLLM" : `Global ${nextProvider}`);
    }
    if (profile) {
      applyModelPreset(profile);
    } else {
      setModelName(defaults.model);
      setBaseUrl(defaults.baseUrl);
      setApiKeyEnvName(defaults.keyEnv);
      if (modelType === "embedding") {
        setRagChunkChars(String(runtimeSettings?.rag_chunk_chars ?? 1200));
        setRagChunkOverlapChars(String(runtimeSettings?.rag_chunk_overlap_chars ?? 160));
        setRagTopK(String(runtimeSettings?.rag_top_k ?? 4));
      }
    }
    setApiKeyValue("");
    setCredentialMode("env");
    setFormError("");
  }

  function defaultProfileFor(nextType: ModelType, nextProvider: ModelProfile["provider"]) {
    const matches = profiles.filter(
      (profile) => profile.model_type === nextType && profile.provider === nextProvider,
    );
    return matches.find((profile) => profile.is_active) ?? matches[0];
  }

  function applyModelPreset(profile: ModelProfile) {
    const defaults = DEFAULTS[profile.model_type][profile.provider];
    setModelName(profile.model_name);
    setBaseUrl(profile.base_url || defaults.baseUrl);
    setApiKeyEnvName(profile.api_key_env_name || defaults.keyEnv);
    if (profile.temperature != null) setTemperature(String(profile.temperature));
    if (profile.max_output_tokens != null) setMaxTokens(String(profile.max_output_tokens));
    setRagChunkChars(profile.rag_chunk_chars == null ? "" : String(profile.rag_chunk_chars));
    setRagChunkOverlapChars(profile.rag_chunk_overlap_chars == null ? "" : String(profile.rag_chunk_overlap_chars));
    setRagTopK(profile.rag_top_k == null ? "" : String(profile.rag_top_k));
    setApiKeyValue("");
    setCredentialMode(profile.id === selectedId && profile.has_api_key && !profile.api_key_env_name ? "direct" : "env");
    setFormError("");
  }

  function changeModelPreset(value: string) {
    if (value === "__custom__") return;
    const profile = providerModelProfiles.find((item) => item.id === value);
    if (profile) applyModelPreset(profile);
  }

  function openNewDraft(nextProvider: ModelProfile["provider"], nextType: ModelType) {
    newDraft(nextProvider, nextType);
    setTestInput(DEFAULT_TEST_INPUT);
    setTestResult(null);
    setEditorOpen(true);
  }

  function openProfileEditor(profileId: string) {
    setSelectedId(profileId);
    setTestInput(DEFAULT_TEST_INPUT);
    setTestResult(null);
    setEditorOpen(true);
  }

  function closeEditor() {
    setEditorOpen(false);
    setFormError("");
    setTestResult(null);
  }

  function buildDraftPayload(): ModelProfilePayload {
    const payload: ModelProfilePayload = {
      model_type: modelType,
      name: name.trim(),
      provider,
      model_name: modelName.trim(),
      base_url: baseUrl.trim(),
      api_key_env_name: credentialMode === "env" ? apiKeyEnvName.trim() : "",
      status,
      temperature: modelType === "chat" && temperature !== "" ? Number(temperature) : null,
      max_output_tokens: modelType === "chat" && maxTokens !== "" ? Number(maxTokens) : null,
      rag_chunk_chars: modelType === "embedding" && ragChunkChars !== "" ? Number(ragChunkChars) : null,
      rag_chunk_overlap_chars: modelType === "embedding" && ragChunkOverlapChars !== "" ? Number(ragChunkOverlapChars) : null,
      rag_top_k: modelType === "embedding" && ragTopK !== "" ? Number(ragTopK) : null,
    };
    if (credentialMode === "direct") {
      return apiKeyValue.trim() ? { ...payload, api_key_value: apiKeyValue.trim() } : payload;
    }
    return { ...payload, api_key_value: "" };
  }

  function currentValidationError() {
    if (!name.trim()) return "프로필 이름을 입력하세요.";
    if (!modelName.trim()) return "모델 이름을 입력하세요.";
    const credentialError = validateDraft(
      provider,
      credentialMode,
      apiKeyEnvName,
      apiKeyValue,
      Boolean(selected?.has_api_key),
    );
    if (credentialError) return credentialError;
    if (modelType === "embedding" && ragChunkChars !== "" && ragChunkOverlapChars !== "") {
      const chunkSize = Number(ragChunkChars);
      const overlap = Number(ragChunkOverlapChars);
      if (overlap > Math.floor(chunkSize / 2)) {
        return "RAG overlap은 chunk size의 절반 이하로 설정해야 합니다.";
      }
    }
    return "";
  }

  async function withToast(title: string, action: () => Promise<void>) {
    try {
      await action();
      showToast({ kind: "success", title });
    } catch (error) {
      showToast({
        kind: "error",
        title: "모델 작업 실패",
        message: error instanceof Error ? error.message : "잠시 후 다시 시도하세요.",
        durationMs: 7000,
      });
    }
  }

  async function save() {
    const validationError = currentValidationError();
    if (validationError) {
      setFormError(validationError);
      showToast({
        kind: "warning",
        title: "모델 설정 확인 필요",
        message: validationError,
        durationMs: 7000,
      });
      return;
    }
    setFormError("");
    await withToast(selectedId ? "모델 프로필 저장됨" : "모델 프로필 생성됨", async () => {
      const payload = buildDraftPayload();
      const saved = selectedId
        ? await updateModelProfile(selectedId, payload)
        : await createModelProfile({ ...payload, is_active: false });
      setSelectedId(saved.id);
      setApiKeyValue("");
      await queryClient.invalidateQueries({ queryKey: ["model-profiles"] });
    });
  }

  async function runConnectionTest() {
    const validationError = currentValidationError();
    if (validationError) {
      setFormError(validationError);
      showToast({
        kind: "warning",
        title: "테스트 전에 설정 확인 필요",
        message: validationError,
        durationMs: 7000,
      });
      return;
    }
    setFormError("");
    setTestingModel(true);
    setTestResult(null);
    try {
      const result = await testModelProfile({
        ...buildDraftPayload(),
        profile_id: selectedId,
        input_message: testInput.trim() || DEFAULT_TEST_INPUT,
      });
      setTestResult(result);
      showToast({
        kind: result.ok ? "success" : "error",
        title: result.ok ? "모델 통신 확인됨" : "모델 통신 실패",
        message: result.ok ? `${result.elapsed_ms}ms · ${result.model_name}` : result.error,
        durationMs: 7000,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "모델 테스트에 실패했습니다.";
      setTestResult({
        ok: false,
        model_type: modelType,
        provider,
        model_name: modelName,
        credential_source: credentialMode === "env" ? "환경변수" : "직접 입력",
        elapsed_ms: 0,
        output: "",
        error: message,
      });
      showToast({ kind: "error", title: "모델 통신 실패", message, durationMs: 7000 });
    } finally {
      setTestingModel(false);
    }
  }

  async function activate(profileId = selectedId) {
    if (!profileId) return;
    await withToast("활성 모델 경로 변경됨", async () => {
      await activateModelProfile(profileId);
      await queryClient.invalidateQueries({ queryKey: ["model-profiles"] });
    });
  }

  async function remove(profileId = selectedId) {
    if (!profileId) return;
    await withToast("모델 프로필 삭제됨", async () => {
      await deleteModelProfile(profileId);
      if (selectedId === profileId) {
        newDraft();
        setEditorOpen(false);
        setTestResult(null);
      }
      await queryClient.invalidateQueries({ queryKey: ["model-profiles"] });
    });
  }

  return (
    <div className="grid gap-4">
      <section className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-slate-950">모델 프로필</h3>
            <p className="mt-1 text-sm text-slate-500">전역 기본 모델과 에이전트에서 선택할 모델 프리셋을 관리합니다.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="button button-primary h-9 text-xs" onClick={() => openNewDraft("openai", "chat")}>
              <Plus size={14} /> Chat 모델
            </button>
            <button className="button h-9 text-xs" onClick={() => openNewDraft("openai", "embedding")}>
              <Plus size={14} /> Embedding 모델
            </button>
          </div>
        </div>

        <div className="grid gap-2 lg:grid-cols-[0.65fr_1fr_1fr]">
          <CompactModelCard label="프로필" value={profiles.length} detail={`${activeCount} active`} />
          <CompactModelCard
            label="Chat 기본"
            value={activeChatProfile?.name ?? "-"}
            detail={activeChatProfile?.model_name ?? "아직 기본 모델이 없습니다"}
          />
          <CompactModelCard
            label="Embedding 기본"
            value={activeEmbeddingProfile?.name ?? "-"}
            detail={activeEmbeddingProfile?.model_name ?? "아직 기본 임베딩이 없습니다"}
          />
        </div>

        <div className="grid gap-2 border border-slate-200 bg-white p-3 md:grid-cols-[minmax(0,1fr)_10rem_10rem]" style={{ borderRadius: 8 }}>
          <label className="search-field">
            <Search className="search-field-icon" size={16} />
            <input
              className="input search-field-input"
              placeholder="프로필, provider, 모델 검색"
              value={profileQuery}
              onChange={(event) => setProfileQuery(event.target.value)}
            />
          </label>
          <select className="input" value={profileTypeFilter} onChange={(event) => setProfileTypeFilter(event.target.value as "" | ModelType)}>
            <option value="">모든 타입</option>
            <option value="chat">chat</option>
            <option value="embedding">embedding</option>
          </select>
          <select className="input" value={profileStatusFilter} onChange={(event) => setProfileStatusFilter(event.target.value as "" | "active" | "inactive")}>
            <option value="">모든 상태</option>
            <option value="active">active</option>
            <option value="inactive">inactive</option>
          </select>
        </div>

        <PaginationControls
          itemLabel="모델"
          page={profilePagination.currentPage}
          pageSize={profilePagination.pageSize}
          pageSizeOptions={[10, 20, 50]}
          placement="top"
          variant="compact"
          total={profilePagination.total}
          onPageChange={profilePagination.setPage}
          onPageSizeChange={profilePagination.setPageSize}
        />

        <div className="hidden overflow-x-auto border border-slate-200 bg-white md:block" style={{ borderRadius: 8 }}>
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-normal text-slate-500">
              <tr>
                <th className="px-3 py-2">Profile</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Provider</th>
                <th className="px-3 py-2">Model</th>
                <th className="px-3 py-2">Route</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Params</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pagedProfiles.map((profile) => (
                <tr key={profile.id} className={`border-t border-slate-100 ${selectedId === profile.id ? "bg-sky-50/60" : ""}`}>
                  <td className="px-3 py-2">
                    <button className="block max-w-64 truncate text-left font-semibold" onClick={() => openProfileEditor(profile.id)}>
                      {profile.name}
                    </button>
                    <div className="max-w-64 truncate text-xs text-slate-500">{keyLabel(profile)}</div>
                  </td>
                  <td className="px-3 py-2">{profile.model_type}</td>
                  <td className="px-3 py-2">{profile.provider}</td>
                  <td className="max-w-56 truncate px-3 py-2 text-slate-600">{profile.model_name}</td>
                  <td className="px-3 py-2">
                    {profile.is_active ? <StatusBadge tone="green">default</StatusBadge> : <span className="text-xs text-slate-400">standby</span>}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge tone={statusTone(profile.status)}>{profile.status}</StatusBadge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{profileParamLabel(profile)}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <button className="button h-8 text-xs" onClick={() => openProfileEditor(profile.id)}>편집</button>
                      <button className="button h-8 text-xs" disabled={profile.status !== "active"} onClick={() => activate(profile.id)}>활성화</button>
                      <button className="button h-8 px-2" aria-label="모델 프로필 삭제" onClick={() => remove(profile.id)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid gap-2 md:hidden">
          {pagedProfiles.map((profile) => (
            <div key={profile.id} className="border border-slate-200 bg-white p-3 text-sm" style={{ borderRadius: 8 }}>
              <div className="flex items-start justify-between gap-3">
                <button className="min-w-0 text-left" onClick={() => openProfileEditor(profile.id)}>
                  <div className="truncate font-semibold">{profile.name}</div>
                  <div className="truncate text-xs text-slate-500">{profile.model_type} · {profile.provider} · {profile.model_name}</div>
                </button>
                <StatusBadge tone={profile.is_active ? "green" : statusTone(profile.status)}>
                  {profile.is_active ? "default" : profile.status}
                </StatusBadge>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className="button h-9 text-xs" disabled={profile.status !== "active"} onClick={() => activate(profile.id)}>활성화</button>
                <button className="button h-9 text-xs" onClick={() => openProfileEditor(profile.id)}>편집</button>
              </div>
            </div>
          ))}
        </div>
        <PaginationControls
          itemLabel="모델"
          page={profilePagination.currentPage}
          pageSize={profilePagination.pageSize}
          pageSizeOptions={[10, 20, 50]}
          placement="bottom"
          total={profilePagination.total}
          onPageChange={profilePagination.setPage}
          onPageSizeChange={profilePagination.setPageSize}
        />
        {!filteredProfiles.length ? (
          <EmptyState
            title={profiles.length ? "조건에 맞는 모델이 없습니다" : "모델 프로필이 없습니다"}
            description={profiles.length ? "검색어와 필터를 조정하세요." : "상단의 Chat 모델 또는 Embedding 모델 버튼으로 새 프로필을 등록하세요."}
          />
        ) : null}
      </section>

      {editorOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button className="absolute inset-0 bg-slate-950/30" aria-label="모델 프로필 창 닫기" onClick={closeEditor} />
          <section
            className="relative flex max-h-[calc(100vh-2rem)] w-[min(58rem,calc(100vw-2rem))] flex-col overflow-hidden border border-slate-200 bg-white shadow-xl"
            style={{ borderRadius: 10 }}
            role="dialog"
            aria-modal="true"
            aria-label={selectedId ? "모델 프로필 편집" : "새 모델 프로필"}
          >
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="font-semibold text-slate-950">{selectedId ? "모델 프로필 편집" : "새 모델 프로필"}</h3>
                <p className="mt-1 text-sm text-slate-500">기본 정보, 인증, 런타임 값을 한 번에 설정하고 바로 통신 테스트를 실행합니다.</p>
              </div>
              <button className="button h-8 w-8 px-0" aria-label="닫기" onClick={closeEditor}>
                <X size={15} />
              </button>
            </header>

            <div className="grid gap-5 overflow-y-auto px-5 py-4">
              <section className="grid gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-900">기본 정보</h4>
                  <StatusBadge tone={modelType === "chat" ? "sky" : "slate"}>{modelType}</StatusBadge>
                </div>
                <div className="grid gap-3 md:grid-cols-[12rem_minmax(0,1fr)]">
                  <Field label="Model type">
                    <select className="input" value={modelType} onChange={(e) => changeModelType(e.target.value as ModelType)}>
                      <option value="chat">chat</option>
                      <option value="embedding">embedding</option>
                    </select>
                  </Field>
                  <Field label="프로필 이름">
                    <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <Field label="Provider">
                    <select className="input" value={provider} onChange={(e) => changeProvider(e.target.value as ModelProfile["provider"])}>
                      {PROVIDERS.map((item) => (
                        <option key={item} value={item}>{item}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Status">
                    <select className="input" value={status} onChange={(e) => setStatus(e.target.value as "active" | "inactive")}>
                      <option value="active">active</option>
                      <option value="inactive">inactive</option>
                    </select>
                  </Field>
                </div>
              </section>

              <section className="grid gap-3 border-t border-slate-100 pt-4">
                <h4 className="text-sm font-semibold text-slate-900">모델 선택</h4>
                <div className="grid gap-2">
                  <Field label="Model name">
                    <select className="input" value={modelPresetValue} onChange={(e) => changeModelPreset(e.target.value)}>
                      {providerModelProfiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name} · {profile.model_name}
                        </option>
                      ))}
                      <option value="__custom__">
                        {providerModelProfiles.length ? "새 모델 직접 입력" : "등록 모델 없음 · 직접 입력"}
                      </option>
                    </select>
                  </Field>
                  <input
                    className="input"
                    value={modelName}
                    placeholder={DEFAULTS[modelType][provider].model}
                    onChange={(e) => setModelName(e.target.value)}
                  />
                  <div className="text-xs text-slate-500">
                    {provider} · {modelType} 등록 모델 {providerModelProfiles.length}개
                  </div>
                </div>
                <Field label="Base URL">
                  <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
                </Field>
              </section>

              <section className="grid gap-3 border-t border-slate-100 pt-4">
                <h4 className="text-sm font-semibold text-slate-900">인증</h4>
                <div className="grid gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      className={`button h-9 ${credentialMode === "env" ? "button-primary" : ""}`}
                      onClick={() => {
                        setCredentialMode("env");
                        setApiKeyValue("");
                        setFormError("");
                      }}
                    >
                      환경변수
                    </button>
                    <button
                      className={`button h-9 ${credentialMode === "direct" ? "button-primary" : ""}`}
                      onClick={() => {
                        setCredentialMode("direct");
                        setFormError("");
                      }}
                    >
                      직접 입력
                    </button>
                  </div>
                  {credentialMode === "env" ? (
                    <Field label="API 키 환경변수">
                      <input
                        className={`input ${formError ? "border-rose-300 bg-rose-50" : ""}`}
                        placeholder={provider === "fake" ? "" : DEFAULTS[modelType][provider].keyEnv}
                        value={apiKeyEnvName}
                        onChange={(e) => {
                          setApiKeyEnvName(e.target.value);
                          if (formError) setFormError("");
                        }}
                      />
                    </Field>
                  ) : (
                    <Field label={`${providerLabel(provider)} API 키`}>
                      <input
                        className={`input ${formError ? "border-rose-300 bg-rose-50" : ""}`}
                        type="password"
                        autoComplete="off"
                        placeholder={selected?.has_api_key ? "저장된 키가 있습니다. 새 값 입력 시 교체됩니다." : apiKeyPlaceholder(provider)}
                        value={apiKeyValue}
                        onChange={(e) => {
                          setApiKeyValue(e.target.value);
                          if (formError) setFormError("");
                        }}
                      />
                    </Field>
                  )}
                </div>
                <div className="border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-600" style={{ borderRadius: 8 }}>
                  {credentialMode === "env"
                    ? `서버 .env에 키를 넣고 환경변수 이름을 입력합니다. 예: ${DEFAULTS[modelType][provider].keyEnv || "OPENAI_API_KEY"}`
                    : "직접 입력한 키는 서버 DB에 저장되며 API 응답에는 다시 노출하지 않습니다."}
                </div>
                {formError ? (
                  <div className="border border-rose-200 bg-rose-50 p-3 text-xs leading-5 text-rose-700" style={{ borderRadius: 8 }}>
                    {formError}
                  </div>
                ) : null}
              </section>

              <section className="grid gap-3 border-t border-slate-100 pt-4">
                <h4 className="text-sm font-semibold text-slate-900">런타임 설정</h4>
                {modelType === "chat" ? (
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Temperature">
                      <input className="input" type="number" min={0} max={2} step={0.1} value={temperature} onChange={(e) => setTemperature(e.target.value)} />
                    </Field>
                    <Field label="Max tokens">
                      <input className="input" type="number" min={1} max={32000} value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} />
                    </Field>
                  </div>
                ) : (
                  <div className="grid gap-3">
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Chunk size">
                        <input
                          className="input"
                          type="number"
                          min={200}
                          max={8000}
                          step={100}
                          value={ragChunkChars}
                          onChange={(e) => setRagChunkChars(e.target.value)}
                        />
                      </Field>
                      <Field label="Chunk overlap">
                        <input
                          className="input"
                          type="number"
                          min={0}
                          max={4000}
                          step={20}
                          value={ragChunkOverlapChars}
                          onChange={(e) => setRagChunkOverlapChars(e.target.value)}
                        />
                      </Field>
                    </div>
                    <Field label="검색 top-k">
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={20}
                        value={ragTopK}
                        onChange={(e) => setRagTopK(e.target.value)}
                      />
                    </Field>
                  </div>
                )}
              </section>

              <section className="grid gap-3 border border-slate-200 bg-slate-50 p-3" style={{ borderRadius: 8 }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">통신 테스트</h4>
                    <p className="mt-1 text-xs text-slate-500">저장 전 초안 값으로도 호출해 보고 응답과 지연 시간을 확인합니다.</p>
                  </div>
                  <button className="button h-9 text-xs" disabled={testingModel} onClick={runConnectionTest}>
                    {testingModel ? <LoaderCircle className="animate-spin" size={14} /> : <Play size={14} />}
                    테스트
                  </button>
                </div>
                <textarea
                  className="input min-h-20"
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                />
                {testResult ? (
                  <div
                    className={`border p-3 text-sm leading-6 ${
                      testResult.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"
                    }`}
                    style={{ borderRadius: 8 }}
                  >
                    <div className="mb-1 flex items-center gap-2 font-semibold">
                      {testResult.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                      {testResult.ok ? "통신 확인됨" : "통신 실패"}
                      <span className="ml-auto text-xs font-medium">{testResult.elapsed_ms}ms</span>
                    </div>
                    <div className="text-xs opacity-80">
                      {testResult.provider} · {testResult.model_name} · {testResult.credential_source}
                    </div>
                    <div className="mt-2 whitespace-pre-wrap">{testResult.ok ? testResult.output : testResult.error}</div>
                  </div>
                ) : null}
              </section>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3">
              <div className="flex flex-wrap gap-2">
                <button className="button h-9 text-xs" disabled={!selectedId || selected?.status !== "active"} onClick={() => activate()}>
                  <Power size={14} /> 기본으로 활성화
                </button>
                <button className="button h-9 text-xs" disabled={!selectedId} onClick={() => remove()}>
                  <Trash2 size={14} /> 삭제
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button className="button h-9 text-xs" onClick={closeEditor}>닫기</button>
                <button className="button button-primary h-9 text-xs" disabled={testingModel} onClick={save}>
                  <Save size={14} /> 저장
                </button>
              </div>
            </footer>
          </section>
        </div>
      ) : null}
    </div>
  );
}

function CompactModelCard({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <div className="min-h-20 border border-slate-200 bg-white px-3 py-2" style={{ borderRadius: 8 }}>
      <div className="text-xs font-semibold uppercase tracking-normal text-slate-500">{label}</div>
      <div className="mt-1 truncate text-base font-semibold text-slate-950">{value}</div>
      <div className="mt-1 truncate text-xs text-slate-500">{detail}</div>
    </div>
  );
}

function keyLabel(profile: ModelProfile) {
  if (profile.has_api_key) return "직접 키 저장됨";
  return profile.api_key_env_name ? `환경변수: ${profile.api_key_env_name}` : "서버 기본값";
}

function profileParamLabel(profile: ModelProfile) {
  if (profile.model_type === "embedding") {
    return `chunk ${profile.rag_chunk_chars ?? "-"} · overlap ${profile.rag_chunk_overlap_chars ?? "-"} · k ${profile.rag_top_k ?? "-"}`;
  }
  return `temp ${profile.temperature ?? "-"} · max ${profile.max_output_tokens ?? "-"}`;
}

function validateDraft(
  provider: ModelProfile["provider"],
  credentialMode: CredentialMode,
  apiKeyEnvName: string,
  apiKeyValue: string,
  hasStoredKey: boolean,
) {
  if (provider === "fake") return "";
  if (credentialMode === "env") {
    const trimmed = apiKeyEnvName.trim();
    if (!trimmed) return "";
    if (!/^[A-Z][A-Z0-9_]{1,99}$/.test(trimmed)) {
      return "API 키 환경변수 이름은 대문자, 숫자, 밑줄만 사용할 수 있습니다. 예: OPENAI_API_KEY";
    }
    return "";
  }
  const trimmed = apiKeyValue.trim();
  if (!trimmed && hasStoredKey) return "";
  if (!trimmed) return "";
  if (!looksLikeProviderKey(provider, trimmed)) {
    return `${providerLabel(provider)} 키 형식을 확인하세요. 예: ${apiKeyPlaceholder(provider)}`;
  }
  return "";
}

function looksLikeProviderKey(provider: ModelProfile["provider"], value: string) {
  if (provider === "openai") {
    return value.startsWith("sk-") || value.startsWith("sk-proj-");
  }
  if (provider === "openai-compatible" || provider === "vllm") return value.trim().length > 0;
  if (provider === "anthropic") return value.startsWith("sk-ant-");
  if (provider === "gemini") return value.startsWith("AIza");
  return true;
}

function providerLabel(provider: ModelProfile["provider"]) {
  if (provider === "openai-compatible") return "OpenAI-compatible";
  if (provider === "vllm") return "vLLM";
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

function apiKeyPlaceholder(provider: ModelProfile["provider"]) {
  if (provider === "anthropic") return "sk-ant-...";
  if (provider === "gemini") return "AIza...";
  if (provider === "openai-compatible") return "서비스별 API 키 또는 EMPTY";
  if (provider === "vllm") return "EMPTY 또는 내부 엔드포인트 키";
  return "sk-proj-...";
}
