import { MIN_PROMPT } from "../pages/studioCreation";
import { Bot, FileText, MessageSquareText, Save, Settings2 } from "lucide-react";
import { useState } from "react";
import type { AgentRegistrationMode } from "./AgentRegistrationMode";
import { AgentExampleQuestionsPanel } from "./AgentExampleQuestionsPanel";
import { AgentIdentityFields } from "./AgentIdentityFields";
import { HelpLabel } from "./ContextHelp";
import { ModelPresetFields } from "./ModelPresetFields";

type SettingsSection = "identity" | "prompt" | "questions" | "model";

export function AgentStudioSettingsPanel({
  compact = false,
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
  compact?: boolean;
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
      <div className={compact ? "grid min-w-0 gap-4" : "grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]"}>
        <nav className={compact ? "grid grid-cols-2 gap-2" : "flex min-w-0 gap-2 overflow-x-auto lg:flex-col lg:overflow-visible"} aria-label="설정 세부 섹션">
          {sections.map((section) => {
            const Icon = section.icon;
            const isActive = activeSection === section.id;
            return (
              <button
                key={section.id}
                className={`flex min-w-0 items-center gap-2 border px-3 py-2 text-left text-sm ${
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
                  <span className={`${compact ? "hidden" : "block"} truncate text-xs ${isActive ? "text-slate-200" : "text-slate-500"}`}>{section.description}</span>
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
                aria-invalid={prompt.trim().length < MIN_PROMPT}
                value={prompt}
                onChange={(event) => onPromptChange(event.target.value)}
              />
              <span className="text-xs text-slate-600">{prompt.trim().length}자 작성 · 최소 {MIN_PROMPT}자</span>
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
