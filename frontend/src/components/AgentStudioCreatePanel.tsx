import { DocumentSearchMode, type ModeProps } from "./DocumentSearchMode";
import { useRef, useState } from "react";
import { MIN_PROMPT, missingField, templateChanged } from "../pages/studioCreation";
import { AGENT_STARTER_TEMPLATES } from "./AgentStarterTemplates";
import { ArrowRight, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { AgentExampleQuestionsPanel } from "./AgentExampleQuestionsPanel";
import { AgentIdentityFields } from "./AgentIdentityFields";
import { AgentIdentityStrip } from "./AgentIdentityStrip";
import { HelpGuideIcon } from "./ContextHelp";
import type { AgentSetupItem } from "./AgentSetupSummary";
import { AgentSetupSummary } from "./AgentSetupSummary";
import { AgentStarterTemplates, type AgentStarterTemplate } from "./AgentStarterTemplates";
import { type AgentRegistrationMode } from "./AgentRegistrationMode";
import { ModelPresetFields } from "./ModelPresetFields";
import { ToolMultiSelect } from "./ToolMultiSelect";
import type { ToolSummary } from "../types/domain";

type Props = {
  mode: AgentRegistrationMode;
  selectedStarterTemplateId: string | null;
  hasManagedModelProfile: boolean;
  setupItems: AgentSetupItem[];
  canCreate: boolean;
  creating: boolean;
  name: string;
  description: string;
  prompt: string;
  exampleQuestions: string[];
  modelProvider: string;
  modelName: string;
  searchMode: ModeProps["searchMode"];
  onSearchMode: ModeProps["onSearchMode"];
  temperature: number;
  maxOutputTokens: number;
  tools: ToolSummary[];
  selectedToolIds: string[];
  requiredToolIds: string[];
  onStarterSelect: (template: AgentStarterTemplate, fillOnly?: boolean) => void;
  onCreate: () => void;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onPromptChange: (value: string) => void;
  onExampleQuestionsChange: (questions: string[]) => void;
  onModelProviderChange: (value: string) => void;
  onModelNameChange: (value: string) => void;
  onTemperatureChange: (value: number) => void;
  onMaxTokensChange: (value: number) => void;
  onToolIdsChange: (toolIds: string[]) => void;
};

export function AgentStudioCreatePanel({
  mode,
  selectedStarterTemplateId,
  hasManagedModelProfile,
  setupItems,
  canCreate, creating,
  name,
  description,
  prompt,
  exampleQuestions,
  modelProvider,
  modelName,
  searchMode, onSearchMode,
  temperature,
  maxOutputTokens,
  tools,
  selectedToolIds,
  requiredToolIds,
  onStarterSelect,
  onCreate,
  onNameChange,
  onDescriptionChange,
  onPromptChange,
  onExampleQuestionsChange,
  onModelProviderChange,
  onModelNameChange,
  onTemperatureChange,
  onMaxTokensChange,
  onToolIdsChange,
}: Props) {
  const developer = mode === "developer";
  const modal = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<AgentStarterTemplate | null>(null);
  const previous = AGENT_STARTER_TEMPLATES.find(t => t.id === selectedStarterTemplateId);
  const problem = missingField(name, description, prompt, exampleQuestions,
    Boolean(hasManagedModelProfile && modelProvider && modelName));
  const remaining = MIN_PROMPT - prompt.trim().length;

  function choose(template: AgentStarterTemplate) {
    if (!templateChanged({ name, description, prompt, exampleQuestions }, previous)) {
      onStarterSelect(template);
      return;
    }
    setPending(template);
    modal.current?.showModal();
  }

  const options = (
    <div className="grid min-w-0 gap-4 py-3">
      <ModelPresetFields provider={modelProvider} modelName={modelName} temperature={temperature}
        maxTokens={maxOutputTokens} disabled={!hasManagedModelProfile} registeredOnly compact
        onProviderChange={onModelProviderChange} onModelNameChange={onModelNameChange}
        onTemperatureChange={onTemperatureChange} onMaxTokensChange={onMaxTokensChange} />
      <ToolMultiSelect label="연결 툴" tools={tools} selectedToolIds={selectedToolIds}
        requiredToolIds={requiredToolIds} defaultPageSize={3} compact helpGuideKey="studio.agent.tools"
        onChange={onToolIdsChange} />
    </div>
  );

  return (
    <div className="studio-create mt-3 min-w-0">
      <fieldset disabled={creating} className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)]">
        <div className="grid min-w-0 gap-4">
          <AgentStarterTemplates selectedTemplateId={selectedStarterTemplateId} compact onSelect={choose} />
          <FlowStep number={1} title="이름과 설명" guideKey="studio.agent.template">
            <AgentIdentityFields name={name} description={description} compact
              namePlaceholder="예: 정책 질의응답 에이전트" onNameChange={onNameChange} onDescriptionChange={onDescriptionChange} />
          </FlowStep>
          <FlowStep number={2} title={developer ? "시스템 프롬프트" : "에이전트 지시문"} guideKey="studio.agent.prompt">
            <textarea className="input min-h-36 leading-6" aria-label="에이전트 지시문" aria-describedby="prompt-count"
              aria-invalid={remaining > 0} placeholder="역할, 사용할 근거, 답변 방식, 확인해야 할 제한사항을 순서대로 적어주세요."
              value={prompt} onChange={e => onPromptChange(e.target.value)} />
            <span id="prompt-count" className={remaining > 0 ? "text-xs text-amber-800" : "text-xs text-slate-600"}>
              {prompt.trim().length}자 작성 · 최소 {MIN_PROMPT}자{remaining > 0 && ` · ${remaining}자 더 입력하세요.`}
            </span>
          </FlowStep>
          <FlowStep number={3} title="첫 테스트 질문" guideKey="studio.agent.examples">
            <p className="text-xs text-slate-600">첫 번째 질문은 저장 후 테스트 창에 채워집니다. 실행 전에 바꿀 수 있습니다.</p>
            <AgentExampleQuestionsPanel questions={exampleQuestions} compact onChange={onExampleQuestionsChange} />
          </FlowStep>
        </div>
        <div className="grid min-w-0 gap-3">
          <DocumentSearchMode searchMode={searchMode} onSearchMode={onSearchMode} />
          {developer ? <>
            <AgentIdentityStrip />
            <AgentSetupSummary title="초안 준비 상태" subtitle="필수 항목을 확인하세요." items={setupItems} compact />
            {options}
          </> : <>
            <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700">
              <strong className="block text-slate-900">저장 후 바로 테스트</strong>
              <p className="mt-1 break-keep leading-6">내 초안으로 저장되며 다른 사람에게 공개되지 않습니다. 문서는 저장 후에 추가할 수 있습니다.</p>
              {selectedStarterTemplateId === "document-rag" &&
                <p className="mt-2">문서 검색을 사용하려면 테스트 전에 문서 탭에서 자료를 등록하세요.</p>}
            </div>
            <details className="min-w-0 rounded-xl border border-slate-200 px-3">
              <summary className="cursor-pointer py-3 text-sm font-medium">
                <SlidersHorizontal size={15} className="mx-1 inline" /> 고급 설정 · 모델 및 도구
                <span className="ml-2 text-xs text-slate-600">도구 {selectedToolIds.length}개</span>
              </summary>
              {options}
            </details>
          </>}
        </div>
      </fieldset>
      <div className="sticky -bottom-4 z-10 mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <span role="status" className={problem ? "text-sm text-amber-800" : "text-xs text-slate-600"}>
          {problem || (creating ? "저장 중…" : "저장만으로는 모델이 실행되지 않습니다.")}
        </span>
        <button type="button" className="button button-primary min-h-11 w-full sm:w-auto"
          disabled={creating || !canCreate} onClick={onCreate}>
          {creating ? "저장 중…" : "초안 저장하고 테스트하기"} <ArrowRight size={16} />
        </button>
      </div>
      <dialog ref={modal} aria-labelledby="change-template" className="m-auto w-[min(92vw,440px)] rounded-xl p-5 text-slate-900 backdrop:bg-slate-950/40">
        <h3 id="change-template" className="font-semibold">{pending?.title} 템플릿을 적용할까요?</h3>
        <p className="my-4 text-sm leading-6">전체 교체를 선택하면 이름, 설명, 지시문과 예시 질문이 바뀝니다. 모델과 도구는 그대로 유지됩니다.</p>
        <form method="dialog" className="flex flex-wrap justify-end gap-2">
          <button className="button">취소</button>
          <button className="button" onClick={() => pending && onStarterSelect(pending, true)}>빈 곳만 채우기</button>
          <button className="button text-red-700" onClick={() => pending && onStarterSelect(pending)}>전체 교체</button>
        </form>
      </dialog>
    </div>
  );
}

function FlowStep({ number, title, guideKey, children }: { number: number; title: string; guideKey?: string; children: ReactNode }) {
  return (
    <section className="grid gap-2 border-t border-slate-200 pt-2.5 first:border-t-0 first:pt-0">
      <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
        <span className="flex h-5 w-5 items-center justify-center bg-slate-900 text-[11px] text-white" style={{ borderRadius: 999 }}>
          {number}
        </span>
        {title}
        {guideKey ? <HelpGuideIcon guideKey={guideKey} /> : null}
      </div>
      {children}
    </section>
  );
}
