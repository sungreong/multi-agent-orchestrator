import { SlidersHorizontal } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { listModelProfileOptions } from "../api/endpoints";
import type { ModelProfile, ModelProfileOption } from "../types/domain";
import { HelpGuideIcon } from "./ContextHelp";

type Props = {
  provider: string;
  modelName: string;
  temperature: number;
  maxTokens: number;
  disabled?: boolean;
  modelType?: ModelProfile["model_type"];
  registeredOnly?: boolean;
  modelLocked?: boolean;
  compact?: boolean;
  onProviderChange: (value: string) => void;
  onModelNameChange: (value: string) => void;
  onTemperatureChange: (value: number) => void;
  onMaxTokensChange: (value: number) => void;
};

const BASE_PROVIDERS: ModelProfile["provider"][] = [
  "fake",
  "openai",
  "anthropic",
  "gemini",
  "openai-compatible",
  "vllm",
];

const DEFAULTS: Record<string, { model: string; temperature: number; maxTokens: number }> = {
  fake: { model: "fake-deterministic", temperature: 0.2, maxTokens: 800 },
  openai: { model: "gpt-4o-mini", temperature: 0.2, maxTokens: 800 },
  anthropic: { model: "claude-sonnet-4-20250514", temperature: 0.2, maxTokens: 800 },
  gemini: { model: "gemini-2.0-flash", temperature: 0.2, maxTokens: 800 },
  "openai-compatible": { model: "provider-model", temperature: 0.2, maxTokens: 800 },
  vllm: { model: "llama-3.1-8b-instruct", temperature: 0.2, maxTokens: 2048 },
};

export function ModelPresetFields({
  provider,
  modelName,
  temperature,
  maxTokens,
  disabled = false,
  modelType = "chat",
  registeredOnly = false,
  modelLocked = false,
  compact = false,
  onProviderChange,
  onModelNameChange,
  onTemperatureChange,
  onMaxTokensChange,
}: Props) {
  const { data: profiles = [] } = useQuery({
    queryKey: ["model-profile-options", modelType],
    queryFn: () => listModelProfileOptions(modelType),
  });
  const providerValues = registeredOnly
    ? profiles.map((profile) => profile.provider)
    : [...BASE_PROVIDERS, ...profiles.map((profile) => profile.provider)];
  if (!registeredOnly && provider && !providerValues.includes(provider as ModelProfile["provider"])) {
    providerValues.push(provider as ModelProfile["provider"]);
  }
  const providers = Array.from(new Set(providerValues));
  const providerProfiles = profiles.filter((profile) => profile.provider === provider);
  const selectedProfile = profiles.find((profile) => profile.provider === provider && profile.model_name === modelName);
  const providerDefaultProfile = providerProfiles.find((profile) => profile.is_active) ?? providerProfiles[0];
  const fallbackProfile = profiles.find((profile) => profile.is_active) ?? profiles[0];
  const modelSelectValue = selectedProfile?.id ?? (registeredOnly ? "" : "__custom__");
  const modelSummary = selectedProfile
    ? `${selectedProfile.name} · temp ${selectedProfile.temperature ?? "-"} · max ${selectedProfile.max_output_tokens ?? "-"}`
    : registeredOnly
      ? profiles.length
        ? "등록 모델을 선택하세요"
        : "관리자 등록 모델 없음"
      : providerProfiles.length
      ? "직접 입력 모델"
      : "등록된 모델 프리셋 없음";
  const modelSelectionDisabled = disabled || modelLocked;

  useEffect(() => {
    if (!registeredOnly || disabled) return;
    if (selectedProfile) return;
    const nextProfile = providerDefaultProfile ?? fallbackProfile;
    if (nextProfile) applyProfile(nextProfile);
  }, [disabled, fallbackProfile?.id, providerDefaultProfile?.id, registeredOnly, selectedProfile?.id]);

  function applyProfile(profile: ModelProfileOption) {
    onProviderChange(profile.provider);
    onModelNameChange(profile.model_name);
    if (profile.temperature != null) onTemperatureChange(profile.temperature);
    if (profile.max_output_tokens != null) onMaxTokensChange(profile.max_output_tokens);
  }

  function changeProvider(nextProvider: string) {
    onProviderChange(nextProvider);
    const nextProfile =
      profiles.find((profile) => profile.provider === nextProvider && profile.is_active) ??
      profiles.find((profile) => profile.provider === nextProvider);
    if (nextProfile) {
      applyProfile(nextProfile);
      return;
    }
    const defaults = DEFAULTS[nextProvider] ?? DEFAULTS.fake;
    onModelNameChange(defaults.model);
    onTemperatureChange(defaults.temperature);
    onMaxTokensChange(defaults.maxTokens);
  }

  function changeModel(value: string) {
    if (value === "__custom__") return;
    const profile = profiles.find((item) => item.id === value);
    if (profile) applyProfile(profile);
  }

  const modelSelects = (
    <div className="grid gap-2 sm:grid-cols-2">
      <label>
        <span className="label">Provider</span>
        <select
          className="input mt-1"
          value={provider}
          disabled={modelSelectionDisabled || !providers.length}
          onChange={(event) => changeProvider(event.target.value)}
        >
          {!providers.length ? <option value="">등록된 모델 없음</option> : null}
          {providers.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="label">Model</span>
        <select
          className="input mt-1"
          value={modelSelectValue}
          disabled={modelSelectionDisabled || (registeredOnly && !providerProfiles.length)}
          onChange={(event) => changeModel(event.target.value)}
        >
          {!providerProfiles.length ? <option value="">등록된 모델 없음</option> : null}
          {providerProfiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name} · {profile.model_name}
            </option>
          ))}
          {!registeredOnly ? <option value="__custom__">{providerProfiles.length ? "직접 입력" : "기본/직접 입력"}</option> : null}
        </select>
      </label>
    </div>
  );

  if (compact) {
    return (
      <div className="grid gap-2 border border-slate-200 bg-slate-50 p-2.5" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
            <SlidersHorizontal size={14} /> 운영 모델
            <HelpGuideIcon guideKey="studio.agent.model" />
          </span>
          <span className="truncate text-xs text-slate-500">
            {selectedProfile?.name ?? modelSummary}
          </span>
        </div>
        {modelSelects}
        {registeredOnly && provider ? (
          <div className="text-xs text-slate-500">{provider} 등록 모델 {providerProfiles.length}개</div>
        ) : null}
        {registeredOnly && !profiles.length ? (
          <div className="border border-dashed border-amber-300 bg-amber-50 p-2 text-xs text-amber-800" style={{ borderRadius: 6 }}>
            Admin Models 탭에서 활성 모델을 먼저 등록해야 합니다.
          </div>
        ) : null}
        <details className="group border-t border-slate-100 pt-2">
          <summary className="cursor-pointer text-xs font-medium text-slate-600 hover:text-slate-950">
            온도/토큰 옵션
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label>
              <span className="label">온도</span>
              <input
                className="input mt-1"
                type="number"
                min={0}
                max={2}
                step={0.1}
                disabled={disabled}
                value={temperature}
                onChange={(event) => onTemperatureChange(Number(event.target.value))}
              />
            </label>
            <label>
              <span className="label">최대 토큰</span>
              <input
                className="input mt-1"
                type="number"
                min={1}
                max={32000}
                disabled={disabled}
                value={maxTokens}
                onChange={(event) => onMaxTokensChange(Number(event.target.value))}
              />
            </label>
          </div>
        </details>
      </div>
    );
  }

  return (
    <div className="grid gap-3 border border-slate-200 bg-slate-50 p-3" style={{ borderRadius: 8 }}>
      <div className="flex items-center justify-between gap-3">
        <span className="label inline-flex items-center gap-1.5">
          모델 파라미터 <HelpGuideIcon guideKey="studio.agent.model" />
        </span>
        <span className="inline-flex min-w-0 items-center gap-1 text-xs text-slate-500">
          <SlidersHorizontal size={13} />
          <span className="truncate">{modelSummary}</span>
        </span>
      </div>
      {modelSelects}
      {registeredOnly && provider ? (
        <div className="text-xs text-slate-500">
          {provider} 등록 모델 {providerProfiles.length}개
        </div>
      ) : null}
      {!registeredOnly ? (
        <input
          className="input"
          aria-label="model name"
          disabled={disabled}
          value={modelName}
          onChange={(event) => onModelNameChange(event.target.value)}
        />
      ) : null}
      {registeredOnly && !profiles.length ? (
        <div className="border border-dashed border-amber-300 bg-amber-50 p-2 text-xs text-amber-800" style={{ borderRadius: 6 }}>
          Admin Models 탭에서 활성 모델을 먼저 등록해야 합니다.
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className="label">온도</span>
          <input
            className="input mt-1"
            type="number"
            min={0}
            max={2}
            step={0.1}
            disabled={disabled}
            value={temperature}
            onChange={(event) => onTemperatureChange(Number(event.target.value))}
          />
        </label>
        <label>
          <span className="label">최대 토큰</span>
          <input
            className="input mt-1"
            type="number"
            min={1}
            max={32000}
            disabled={disabled}
            value={maxTokens}
            onChange={(event) => onMaxTokensChange(Number(event.target.value))}
          />
        </label>
      </div>
    </div>
  );
}
