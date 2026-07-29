import { Save } from "lucide-react";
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
  name: string;
  description: string;
  prompt: string;
  exampleQuestions: string[];
  modelProvider: string;
  modelName: string;
  temperature: number;
  maxOutputTokens: number;
  tools: ToolSummary[];
  selectedToolIds: string[];
  requiredToolIds: string[];
  onStarterSelect: (template: AgentStarterTemplate) => void;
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
  canCreate,
  name,
  description,
  prompt,
  exampleQuestions,
  modelProvider,
  modelName,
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
  return (
    <div className="mt-3 grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,27rem)]">
      <div className="grid min-w-0 content-start gap-2.5 border border-dashed border-slate-300 bg-slate-50 p-3" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold">{mode === "developer" ? "심화 설계로 Agent 만들기" : "심플 작성으로 Agent 만들기"}</div>
            <div className="mt-0.5 text-xs text-slate-500">
              {mode === "developer"
                ? "프롬프트, 모델, 문서, Tool, 테스트 기준을 명시해 운영 전 검증합니다."
                : "목적과 대표 질문을 먼저 적고 빠르게 초안으로 저장해 테스트합니다."}
            </div>
          </div>
          <span className="border border-slate-200 bg-white px-2 py-1 text-xs text-slate-500" style={{ borderRadius: 999 }}>
            {mode === "developer" ? "상세 설정 포함" : "빠른 초안"}
          </span>
        </div>
        <CreationModeBrief mode={mode} />
        {!hasManagedModelProfile ? (
          <div className="border border-dashed border-amber-300 bg-amber-50 p-3 text-sm text-amber-800" style={{ borderRadius: 8 }}>
            Admin Models 탭에서 활성 모델이 등록되어야 Studio에서 에이전트를 만들 수 있습니다.
          </div>
        ) : null}
        <FlowStep number={1} title="목적과 노출 정보" guideKey="studio.agent.template">
          <AgentStarterTemplates selectedTemplateId={selectedStarterTemplateId} compact onSelect={onStarterSelect} />
          <AgentIdentityFields
            name={name}
            description={description}
            compact
            namePlaceholder="예: 정책 질의응답 에이전트"
            onNameChange={onNameChange}
            onDescriptionChange={onDescriptionChange}
          />
        </FlowStep>
        <FlowStep number={2} title={mode === "developer" ? "시스템 프롬프트" : "에이전트 지시문"} guideKey="studio.agent.prompt">
          <textarea
            className="input min-h-32"
            placeholder="역할, 사용할 근거, 답변 방식, 확인해야 할 제한사항을 순서대로 적어주세요."
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
          />
        </FlowStep>
        <FlowStep number={3} title="배포 예시">
          <AgentExampleQuestionsPanel
            questions={exampleQuestions}
            compact
            onChange={onExampleQuestionsChange}
          />
        </FlowStep>
        <FlowStep number={4} title="운영 모델">
          <ModelPresetFields
            provider={modelProvider}
            modelName={modelName}
            temperature={temperature}
            maxTokens={maxOutputTokens}
            disabled={!hasManagedModelProfile}
            registeredOnly
            compact
            onProviderChange={onModelProviderChange}
            onModelNameChange={onModelNameChange}
            onTemperatureChange={onTemperatureChange}
            onMaxTokensChange={onMaxTokensChange}
          />
        </FlowStep>
      </div>
      <div className="grid min-w-0 content-start gap-2">
        <AgentIdentityStrip />
        <AgentSetupSummary
          title="초안 준비 상태"
          subtitle="필수 항목이 채워지면 내 초안으로 생성할 수 있습니다."
          items={setupItems}
          compact
          footer={
            <button
              className="button button-primary w-full justify-center"
              disabled={!canCreate}
              title={canCreate ? "초안 생성" : "이름, 설명, 지시문, 대표 질문, 활성 모델을 확인하세요."}
              onClick={onCreate}
            >
              <Save size={16} /> 내 초안으로 생성
            </button>
          }
        />
        <ToolMultiSelect
          label="연결 툴"
          tools={tools}
          selectedToolIds={selectedToolIds}
          requiredToolIds={requiredToolIds}
          defaultPageSize={3}
          compact
          helpGuideKey="studio.agent.tools"
          onChange={onToolIdsChange}
        />
      </div>
    </div>
  );
}

function CreationModeBrief({ mode }: { mode: AgentRegistrationMode }) {
  const simpleActive = mode === "user";
  return (
    <div className="grid gap-2 md:grid-cols-2">
      <ModeBriefCard
        active={simpleActive}
        title="심플 작성"
        summary="목적, 지시문, 대표 질문만으로 초안을 만들고 Chat에서 바로 테스트합니다."
        items={["초안 속도 우선", "비개발 사용자", "나중에 문서/Tool 추가"]}
      />
      <ModeBriefCard
        active={!simpleActive}
        title="심화 설계"
        summary="모델, 문서, Tool, 테스트와 Trace까지 확인해 운영 투입 전에 검증합니다."
        items={["운영 품질 우선", "Admin/개발자", "문서·Tool 계약 포함"]}
      />
    </div>
  );
}

function ModeBriefCard({ active, title, summary, items }: { active: boolean; title: string; summary: string; items: string[] }) {
  return (
    <section
      className={`border p-2.5 text-xs ${active ? "border-slate-900 bg-white text-slate-900" : "border-slate-200 bg-slate-50 text-slate-500"}`}
      style={{ borderRadius: 8 }}
    >
      <div className="font-semibold">{title}</div>
      <p className="mt-1 leading-5">{summary}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        {items.map((item) => (
          <span key={item} className="border border-slate-200 bg-white px-1.5 py-0.5" style={{ borderRadius: 999 }}>
            {item}
          </span>
        ))}
      </div>
    </section>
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
