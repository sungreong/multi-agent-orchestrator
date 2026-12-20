import {
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  Play,
  Plus,
  Save,
  Search,
  X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ModelProfileList } from "./admin/ModelProfileList";
import { apiFetch } from "../api/client";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { EmptyState, Field, StatusBadge } from "./admin/AdminUi";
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
  const { data: profiles = [], isError, isPending, refetch } = useQuery({ queryKey: ["model-profiles"], queryFn: listModelProfiles });
  const { data: runtimeSettings } = useQuery({ queryKey: ["admin-runtime-settings"], queryFn: getAdminRuntimeSettings });
  const { data: pins } = useQuery({ queryKey: ["release-models"],
    queryFn: () => apiFetch<Record<string, { profile_id?: string }>>("/api/admin/release-models") });
  const pinned = (id: string) => Object.values(pins ?? {}).filter(p => p.profile_id === id).length;
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const customName = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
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
    if (editorOpen) dialog.current?.showModal();
  }, [editorOpen]);

  function loadProfile(selected: ModelProfile) {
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
  }

  function newDraft(nextProvider: ModelProfile["provider"] = "fake", nextType: ModelType = modelType) {
    const defaults = DEFAULTS[nextType][nextProvider];
    setSelectedId(null);
    customName.current = false;
    setModelType(nextType);
    setName(providerLabel(nextProvider) + (nextType === "embedding" ? " 문서 검색" : " 채팅"));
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
    if (!selectedId && !customName.current) setName(providerLabel(provider) + (nextType === "embedding" ? " 문서 검색" : " 채팅"));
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
    if (!selectedId && !customName.current) {
      setName(providerLabel(nextProvider) + (modelType === "embedding" ? " 문서 검색" : " 채팅"));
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
    if (value === "__custom__") { setModelName(""); return; }
    const profile = providerModelProfiles.find((item) => item.id === value);
    if (profile) applyModelPreset(profile);
  }

  function openNewDraft(nextProvider: ModelProfile["provider"], nextType: ModelType) {
    newDraft(nextProvider, nextType);
    setDirty(false);
    setTestInput(DEFAULT_TEST_INPUT);
    setTestResult(null);
    setEditorOpen(true);
  }

  function openProfileEditor(profileId: string) {
    const profile = profiles.find(p => p.id === profileId);
    if (!profile) return;
    loadProfile(profile);
    setDirty(false);
    setSelectedId(profileId);
    setTestInput(DEFAULT_TEST_INPUT);
    setTestResult(null);
    setEditorOpen(true);
  }

  function copyProfile(profile: ModelProfile) {
    openNewDraft(profile.provider, profile.model_type);
    loadProfile(profile);
    customName.current = true;
    setName(profile.name + " 복사본");
    setStatus("inactive");
    if (profile.has_api_key) setCredentialMode("env");
    setDirty(true);
  }

  function closeEditor(saved = false) {
    if (!saved && (testingModel || busy || (dirty && !window.confirm("저장하지 않은 변경을 버릴까요?")))) return;
    dialog.current?.close();
    setSelectedId(null);
    setDirty(false);
    setApiKeyValue("");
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
    if (name.trim().length < 2) return "프로필 이름은 두 글자 이상 입력하세요.";
    if ((provider === "openai-compatible" || provider === "vllm") && !baseUrl.trim()) return "서버 주소를 입력하세요.";
    if (credentialMode === "direct" && !apiKeyValue.trim() && selected?.has_api_key &&
        (selected.provider !== provider || selected.base_url !== baseUrl.trim())) return "연결 대상이 바뀌었습니다. 키를 다시 입력하거나 환경변수를 선택하세요.";
    if (dialog.current && !dialog.current.querySelector("form")?.reportValidity()) return "입력 범위를 확인하세요.";
    if (name.trim().length > 255 || modelName.trim().length > 255) return "이름과 모델 ID는 각각 255자까지 입력할 수 있습니다.";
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
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["model-profile-options"] });
      showToast({ kind: "success", title });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "다시 시도하세요.");
      showToast({
        kind: "error",
        title: "모델 작업 실패",
        message: error instanceof Error ? error.message : "잠시 후 다시 시도하세요.",
        durationMs: 7000,
      });
    } finally { setBusy(false); }
  }

  async function save() {
    const validationError = currentValidationError();
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setFormError("");
    if (selected?.has_api_key && credentialMode === "env" &&
        !window.confirm("저장하면 기존에 직접 저장한 API 키가 삭제됩니다. 인증 방식을 변경할까요?")) return;
    if (selected && (selected.is_active || pinned(selected.id)) &&
        !window.confirm(selected.name + "은 현재 사용 중입니다. 저장하면 다음 실행부터 변경된 설정을 사용합니다. 저장할까요?")) return;
    await withToast(selectedId ? "모델 프로필 저장됨" : "모델 프로필 생성됨", async () => {
      const payload = buildDraftPayload();
      if (selectedId) await updateModelProfile(selectedId, payload);
      else await createModelProfile({ ...payload, is_active: false });
      closeEditor(true);
      await queryClient.invalidateQueries({ queryKey: ["model-profiles"] });
    });
  }

  async function runConnectionTest() {
    const validationError = currentValidationError();
    if (validationError) {
      setFormError(validationError);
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

    } finally {
      setTestingModel(false);
    }
  }

  async function activate(profileId = selectedId) {
    if (!profileId) return;
    const profile = profiles.find(p => p.id === profileId);
    if (!profile || profile.is_active) return;
    const chat = profile.model_type === "chat";
    const previous = chat ? activeChatProfile : activeEmbeddingProfile;
    const impact = chat ? "고정하지 않은 배포 에이전트의 다음 실행부터 적용됩니다." : "문서 검색의 기본 설정이 바뀝니다.";
    if (!window.confirm([chat ? "기본 채팅 모델 변경" : "기본 검색 모델 변경",
      (previous?.name ?? "미지정") + " → " + profile.name, profile.provider + " / " + profile.model_name, impact].join("\n"))) return;
    await withToast("기본 모델 변경됨", async () => {
      await activateModelProfile(profileId);
      await queryClient.invalidateQueries({ queryKey: ["model-profiles"] });
    });
  }

  async function remove(profileId = selectedId) {
    if (!profileId) return;
    const profile = profiles.find(p => p.id === profileId);
    if (!profile || !window.confirm(profile.name + " (" + profile.model_name + ") 프로필을 삭제할까요?")) return;
    await withToast("모델 프로필 삭제됨", async () => {
      await deleteModelProfile(profileId);
      await queryClient.invalidateQueries({ queryKey: ["model-profiles"] });
    });
  }

  if (isPending) return <p role="status">모델 프로필을 불러오는 중…</p>;
  if (isError) return <p role="alert">프로필을 불러오지 못했습니다. <button className="button" onClick={() => void refetch()}>다시 시도</button></p>;
  const validationOnly = modelType === "embedding";
  const testLabel = validationOnly ? "설정 검증" : provider === "fake" ? "모의 응답 테스트" : "연결 테스트";
  return (
    <div className="grid min-w-0 gap-4">
      <section className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-slate-950">모델 프로필</h3>
            <p className="mt-1 text-sm text-slate-500">전역 기본 모델과 에이전트에서 선택할 모델 프리셋을 관리합니다.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="button button-primary h-9 text-xs" onClick={() => openNewDraft("openai", "chat")}>
              <Plus size={14} /> 채팅 모델
            </button>
            <button className="button h-9 text-xs" onClick={() => openNewDraft("openai", "embedding")}>
              <Plus size={14} /> 문서 검색 모델
            </button>
          </div>
        </div>

        <div className="grid gap-2 lg:grid-cols-[0.65fr_1fr_1fr]">
          <CompactModelCard label="프로필" value={profiles.length} detail={`${activeCount}개 사용 가능`} />
          <CompactModelCard
            label="기본 채팅 모델"
            value={activeChatProfile?.name ?? "-"}
            detail={activeChatProfile?.model_name ?? "아직 기본 모델이 없습니다"}
          />
          <CompactModelCard
            label="기본 검색 모델"
            value={activeEmbeddingProfile?.name ?? "-"}
            detail={activeEmbeddingProfile?.model_name ?? "아직 기본 임베딩이 없습니다"}
          />
        </div>

        <div className="grid gap-2 border border-slate-200 bg-white p-3 md:grid-cols-[minmax(0,1fr)_10rem_10rem]" style={{ borderRadius: 8 }}>
          <label className="search-field">
            <Search className="search-field-icon" size={16} />
            <input
              className="input search-field-input"
              placeholder="프로필, 제공사, 모델 ID 검색"
              value={profileQuery}
              onChange={(event) => setProfileQuery(event.target.value)}
            />
          </label>
          <select className="input" aria-label="모델 유형 필터" value={profileTypeFilter} onChange={(event) => setProfileTypeFilter(event.target.value as "" | ModelType)}>
            <option value="">모든 유형</option>
            <option value="chat">채팅</option>
            <option value="embedding">문서 검색</option>
          </select>
          <select className="input" aria-label="사용 상태 필터" value={profileStatusFilter} onChange={(event) => setProfileStatusFilter(event.target.value as "" | "active" | "inactive")}>
            <option value="">모든 상태</option>
            <option value="active">사용 가능</option>
            <option value="inactive">사용 중지</option>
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

        <ModelProfileList profiles={pagedProfiles} busy={busy} pinned={pinned} edit={openProfileEditor}
          copy={copyProfile} activate={activate} remove={remove}/>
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
            description={profiles.length ? "검색어와 필터를 조정하세요." : "상단의 채팅 모델 또는 문서 검색 모델 버튼으로 새 프로필을 등록하세요."}
          />
        ) : null}
      </section>

      {editorOpen ? (
        <dialog ref={dialog} className="m-auto w-[min(54rem,calc(100vw-1.5rem))] max-w-none rounded-xl p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40"
          onCancel={e => { e.preventDefault(); closeEditor(); }}
          aria-label={selectedId ? "모델 프로필 편집" : "새 모델 프로필"}>
          <section className="flex max-h-[calc(100dvh-2rem)] flex-col">
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="font-semibold text-slate-950">{selectedId ? "모델 프로필 편집" : "새 모델 프로필"}</h3>
                <p className="mt-1 text-sm text-slate-500">{selected?.is_active ? "현재 기본 모델입니다. 변경 사항은 저장 후 다음 실행부터 적용됩니다." : selected && pinned(selected.id) ? "배포 " + pinned(selected.id) + "건에 고정되어 있습니다." : "저장한 뒤 목록에서 기본 모델로 지정할 수 있습니다."}</p>
              </div>
              <button className="button h-8 w-8 px-0" aria-label="닫기" onClick={() => closeEditor()}>
                <X size={15} />
              </button>
            </header>

            <form className="min-h-0 overflow-y-auto px-4 py-4" onSubmit={e => e.preventDefault()}
              onChangeCapture={e => { setTestResult(null); setFormError(""); if ((e.target as HTMLElement).tagName !== "TEXTAREA") setDirty(true); }}>
            <fieldset className="grid min-w-0 gap-4" disabled={testingModel || busy}>
              {validationOnly && <p className="rounded-lg bg-indigo-50 p-3 text-sm">현재 문서 검색은 로컬에서 벡터를 생성합니다. 외부 임베딩 API 연결은 검사하지 않습니다.</p>}
              <section className="grid gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-900">기본 정보</h4>
                  <StatusBadge tone={modelType === "chat" ? "sky" : "slate"}>{validationOnly ? "문서 검색" : "채팅"}</StatusBadge>
                </div>
                <div className="grid gap-3 md:grid-cols-[12rem_minmax(0,1fr)]">
                  <Field label="모델 유형">
                    <select className="input" disabled={!!selected && (selected.is_active || pinned(selected.id) > 0)} value={modelType} onChange={(e) => changeModelType(e.target.value as ModelType)}>
                      <option value="chat">채팅</option>
                      <option value="embedding">문서 검색</option>
                    </select>
                  </Field>
                  <Field label="프로필 이름">
                    <input className="input" value={name} onChange={(e) => { customName.current = true; setName(e.target.value); }} />
                  </Field>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <Field label="제공사">
                    <select className="input" disabled={!!selected && pinned(selected.id) > 0} value={provider} onChange={(e) => changeProvider(e.target.value as ModelProfile["provider"])}>
                      {PROVIDERS.map((item) => (
                        <option key={item} value={item}>{providerLabel(item)}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="사용 상태">
                    <select className="input" disabled={!!selected && (selected.is_active || pinned(selected.id) > 0)} value={status} onChange={(e) => setStatus(e.target.value as "active" | "inactive")}>
                      <option value="active">사용 가능</option>
                      <option value="inactive">사용 중지</option>
                    </select>
                  </Field>
                </div>
              </section>

              <section className="grid gap-3 border-t border-slate-100 pt-4">
                <h4 className="text-sm font-semibold text-slate-900">모델 선택</h4>
                <div className="grid gap-2">
                  {providerModelProfiles.length > 0 && <Field label="기존 설정 불러오기">
                    <select className="input" disabled={!!selected && pinned(selected.id) > 0} value={modelPresetValue} onChange={(e) => changeModelPreset(e.target.value)}>
                      {providerModelProfiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name} · {profile.model_name}
                        </option>
                      ))}
                      <option value="__custom__">
                        {providerModelProfiles.length ? "새 모델 직접 입력" : "등록 모델 없음 · 직접 입력"}
                      </option>
                    </select>
                  </Field>}
                  <Field label="모델 ID">
                  <input
                    className="input"
                    aria-label="모델 ID" disabled={!!selected && pinned(selected.id) > 0}
                    value={modelName}
                    placeholder={DEFAULTS[modelType][provider].model}
                    onChange={(e) => setModelName(e.target.value)}
                  />
                  </Field>
                </div>
                {provider !== "fake" && <Field label="서버 주소 (Base URL)">
                  <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
                </Field>}
              </section>

              {provider !== "fake" && <section className="grid gap-3 border-t border-slate-100 pt-4">
                <h4 className="text-sm font-semibold text-slate-900">인증</h4>
                <div className="grid gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      className={`button h-9 ${credentialMode === "env" ? "button-primary" : ""}`}
                      onClick={() => {
                        setDirty(true); setTestResult(null);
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
                        setDirty(true); setTestResult(null);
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
                        placeholder={DEFAULTS[modelType][provider].keyEnv}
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
              </section>}

              <details className="rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer text-sm font-semibold">{validationOnly ? "문서 분할과 검색 개수" : "응답 다양성과 길이"} · 고급 설정</summary>
                <div className="mt-3">
                {modelType === "chat" ? (
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="응답 다양성 (Temperature)">
                      <input className="input" type="number" min={0} max={2} step={0.1} value={temperature} onChange={(e) => setTemperature(e.target.value)} />
                    </Field>
                    <Field label="최대 출력 토큰">
                      <input className="input" type="number" min={1} max={32000} value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} />
                    </Field>
                  </div>
                ) : (
                  <div className="grid gap-3">
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="분할 크기 (글자)">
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
                      <Field label="겹치는 글자 수">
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
                    <Field label="검색 결과 수">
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
                </div>
              </details>

              <section className="grid gap-3 border border-slate-200 bg-slate-50 p-3" style={{ borderRadius: 8 }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">{testLabel}</h4>
                    <p className="mt-1 text-xs text-slate-500">{validationOnly ? "분할 크기, 겹침 범위와 검색 개수를 검사합니다." : provider === "fake" ? "외부 호출 없이 모의 응답을 확인합니다." : "저장 전 입력한 설정으로 모델을 호출합니다. 사용료가 발생할 수 있습니다."}</p>
                  </div>
                  <button className="button h-9 text-xs" disabled={testingModel} onClick={runConnectionTest}>
                    {testingModel ? <LoaderCircle className="animate-spin" size={14} /> : <Play size={14} />}
                    {validationOnly ? "검증" : "테스트"}
                  </button>
                </div>
                {!validationOnly && <textarea aria-label="테스트 질문" maxLength={1000}
                  className="input min-h-20"
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                />}
                {testResult ? (
                  <div
                    className={`border p-3 text-sm leading-6 ${
                      testResult.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"
                    }`}
                    style={{ borderRadius: 8 }}
                  >
                    <div className="mb-1 flex items-center gap-2 font-semibold">
                      {testResult.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                      {testLabel + (testResult.ok ? " 성공" : " 실패")}
                      <span className="ml-auto text-xs font-medium">{testResult.elapsed_ms}ms</span>
                    </div>
                    <div className="text-xs opacity-80">
                      {testResult.provider} · {testResult.model_name} · {testResult.credential_source}
                    </div>
                    <div className="mt-2 whitespace-pre-wrap">{testResult.ok ? testResult.output : testResult.error}</div>
                  </div>
                ) : null}
              </section>
            </fieldset>
            </form>
            {formError && <p className="bg-rose-50 px-4 py-2 text-sm text-rose-800" role="alert">{formError}</p>}
            <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
              {testResult && !testResult.ok && <span className="mr-auto text-xs text-rose-700" role="alert">{testLabel} 실패</span>}
              {testResult?.ok && <span className="mr-auto text-xs text-emerald-800" role="status">{testLabel} 성공 · {testResult.elapsed_ms}ms</span>}
              <button className="button text-xs" disabled={busy || testingModel} onClick={() => closeEditor()}>취소</button>
              <button className="button button-primary text-xs" disabled={testingModel || busy || (!!selectedId && !dirty)} onClick={save}>
                <Save size={14} />{busy ? "저장 중…" : selectedId ? "변경 저장" : "프로필 등록"}
              </button>
            </footer>
          </section>
        </dialog>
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
  if (!trimmed) return "직접 사용할 API 키를 입력하거나 환경변수 방식을 선택하세요.";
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
  if (provider === "openai") return "OpenAI";
  if (provider === "fake") return "모의 모델 (Fake)";
  if (provider === "openai-compatible") return "OpenAI 호환";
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
