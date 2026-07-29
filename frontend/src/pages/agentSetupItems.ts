import type { AgentSetupItem } from "../components/AgentSetupSummary";
import { AGENT_STARTER_TEMPLATES } from "../components/AgentStarterTemplates";
import { formatVersionStatus } from "./agentBuilderUtils";

export function buildNewAgentSetupItems({
  selectedStarterTemplateId,
  name,
  description,
  prompt,
  modelProvider,
  modelName,
  hasBasicInfo,
  hasPrompt,
  hasModelConfig,
  selectedToolCount,
  exampleQuestionCount,
}: {
  selectedStarterTemplateId: string | null;
  name: string;
  description: string;
  prompt: string;
  modelProvider: string;
  modelName: string;
  hasBasicInfo: boolean;
  hasPrompt: boolean;
  hasModelConfig: boolean;
  selectedToolCount: number;
  exampleQuestionCount: number;
}): AgentSetupItem[] {
  return [
    {
      id: "template",
      label: "시작 목적",
      detail: selectedStarterTemplateId
        ? AGENT_STARTER_TEMPLATES.find((template) => template.id === selectedStarterTemplateId)?.title ?? "템플릿 적용"
        : "직접 작성",
      status: selectedStarterTemplateId ? "done" : "info",
      optional: true,
    },
    {
      id: "basic",
      label: "이름과 설명",
      detail: hasBasicInfo ? `${name.trim()} · ${description.trim()}` : "Planner가 호출할 에이전트를 고를 수 있게 이름과 설명이 필요합니다.",
      status: hasBasicInfo ? "done" : "todo",
    },
    {
      id: "prompt",
      label: "지시문",
      detail: hasPrompt ? `${prompt.trim().length}자 작성됨` : "역할, 근거 사용, 답변 기준을 조금 더 구체화하세요.",
      status: hasPrompt ? "done" : "todo",
    },
    {
      id: "model",
      label: "모델",
      detail: hasModelConfig ? `${modelProvider} · ${modelName}` : "Admin Models에서 활성 모델 등록이 필요합니다.",
      status: hasModelConfig ? "done" : "warning",
    },
    {
      id: "examples",
      label: "대표 질문",
      detail: exampleQuestionCount ? `${exampleQuestionCount}개 등록` : "배포 검토용 대표 질문을 1개 이상 등록하세요.",
      status: exampleQuestionCount ? "done" : "todo",
    },
    {
      id: "tools",
      label: "Tools",
      detail: selectedToolCount ? `${selectedToolCount}개 연결 예정` : "필요한 경우 계산, 검색, 체크리스트 툴을 연결하세요.",
      status: selectedToolCount ? "done" : "info",
      optional: true,
    },
  ];
}

export function buildSelectedAgentSetupItems({
  name,
  modelName,
  hasBasicInfo,
  hasPrompt,
  hasModelConfig,
  assetCount,
  toolCount,
  successfulTestCount,
  exampleQuestionCount,
  canTest,
  hasPendingReview,
  canRequestPublish,
  agentStatus,
  lifecycleStatus,
}: {
  name: string;
  modelName: string;
  hasBasicInfo: boolean;
  hasPrompt: boolean;
  hasModelConfig: boolean;
  assetCount: number;
  toolCount: number;
  successfulTestCount: number;
  exampleQuestionCount: number;
  canTest: boolean;
  hasPendingReview: boolean;
  canRequestPublish: boolean;
  agentStatus?: string;
  lifecycleStatus?: string;
}): AgentSetupItem[] {
  return [
    {
      id: "settings",
      label: "기본 설정",
      detail: `${name.trim() || "이름 없음"} · ${modelName || "모델 없음"}`,
      status: hasBasicInfo && hasPrompt && hasModelConfig ? "done" : "todo",
    },
    {
      id: "documents",
      label: "문서",
      detail: assetCount ? `${assetCount}개 문서 연결` : "문서 없이 프롬프트와 툴만 사용합니다.",
      status: assetCount ? "done" : "info",
      optional: true,
    },
    {
      id: "tools",
      label: "Tools",
      detail: toolCount ? `${toolCount}개 연결` : "연결된 툴 없음",
      status: toolCount ? "done" : "info",
      optional: true,
    },
    {
      id: "test",
      label: "테스트",
      detail: successfulTestCount ? `${successfulTestCount}회 성공 기록` : "배포 전에 테스트 탭에서 응답을 확인하세요.",
      status: successfulTestCount ? "done" : canTest ? "warning" : "info",
      optional: true,
    },
    {
      id: "examples",
      label: "대표 질문",
      detail: exampleQuestionCount ? `${exampleQuestionCount}개 등록` : "배포 요청 전 대표 질문을 등록하세요.",
      status: exampleQuestionCount ? "done" : "todo",
    },
    {
      id: "publish",
      label: "배포",
      detail: hasPendingReview ? "관리자 검토 중" : canRequestPublish ? "배포 요청 가능" : formatVersionStatus(lifecycleStatus ?? ""),
      status: hasPendingReview || agentStatus === "published" ? "done" : "info",
      optional: true,
    },
  ];
}
