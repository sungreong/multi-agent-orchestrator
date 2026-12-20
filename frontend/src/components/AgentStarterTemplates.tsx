import { Calculator, FileText, ListChecks, MessageSquareText } from "lucide-react";

type TemplateIcon = "qa" | "document" | "review" | "calculator";

export type AgentStarterTemplate = {
  id: string;
  title: string;
  description: string;
  name: string;
  shortDescription: string;
  prompt: string;
  testInput: string;
  exampleQuestions: string[];
  toolKeywords: string[];
  icon: TemplateIcon;
};

export const AGENT_STARTER_TEMPLATES: AgentStarterTemplate[] = [
  {
    id: "operations-qa",
    title: "업무 Q&A",
    description: "질문을 정리하고 근거 중심으로 답변합니다.",
    name: "업무 질의응답",
    shortDescription: "사내 정책, 업무 기준, 담당자/절차 질문에 문서 근거로 답합니다. 근거가 없으면 필요한 정보를 되묻습니다.",
    testInput: "휴가 정책을 확인할 때 어떤 정보를 먼저 물어봐야 해?",
    exampleQuestions: [
      "휴가 정책을 확인할 때 어떤 정보를 먼저 물어봐야 해?",
      "이 업무 기준에 맞춰 다음 요청을 어떻게 처리하면 돼?",
    ],
    toolKeywords: ["rag", "document", "문서", "검색"],
    icon: "qa",
    prompt: [
      "사내 업무 질문에 한국어로 간결하게 답하세요. 사용자가 다른 언어를 요청하면 그 언어를 사용하세요.",
      "제공된 자료와 사용 가능한 도구에서 근거를 확인하고, 확인한 사실과 추정을 구분하세요.",
      "정보가 부족하면 모르는 내용을 밝히고, 답변에 꼭 필요한 질문 한 가지를 하세요.",
    ].join("\n"),
  },
  {
    id: "document-rag",
    title: "문서 검색",
    description: "업로드한 파일을 찾아 출처와 함께 답합니다.",
    name: "문서 검색",
    shortDescription: "업로드 문서의 절차, 조건, 담당자, 예외사항을 찾아 출처와 함께 답하는 문서 근거형 에이전트입니다.",
    testInput: "업로드한 문서 기준으로 핵심 절차를 3줄로 요약해줘.",
    exampleQuestions: [
      "업로드한 문서 기준으로 핵심 절차를 3줄로 요약해줘.",
      "이 문서에서 담당자와 처리 조건을 찾아줘.",
    ],
    toolKeywords: ["rag", "retrieval", "search", "문서", "검색"],
    icon: "document",
    prompt: [
      "업로드된 문서를 바탕으로 사내 업무 질문에 한국어로 답하세요.",
      "문서에서 확인한 결론을 먼저 말하고 출처와 관련 내용을 덧붙이세요.",
      "자료가 부족하거나 서로 다르면 어떤 점을 확인해야 하는지 설명하세요. 출처를 지어내지 마세요.",
    ].join("\n"),
  },
  {
    id: "review-checklist",
    title: "검토 체크리스트",
    description: "입력 내용을 기준표로 점검하고 누락을 표시합니다.",
    name: "검토 체크리스트",
    shortDescription: "요청이나 문서가 기준을 충족하는지 점검하고 누락, 위험, 확인 필요 항목을 체크리스트로 표시합니다.",
    testInput: "아래 요청이 배포 준비됐는지 체크리스트로 검토해줘: 사용자 공지 초안 작성",
    exampleQuestions: [
      "아래 요청이 배포 준비됐는지 체크리스트로 검토해줘: 사용자 공지 초안 작성",
      "다음 변경사항에서 누락된 검토 항목을 알려줘.",
    ],
    toolKeywords: ["checklist", "검토", "review"],
    icon: "review",
    prompt: [
      "요청이나 문서를 명시된 요구사항과 정책에 맞춰 검토하고 한국어로 답하세요.",
      "항목별로 충족, 주의, 누락을 구분한 체크리스트를 작성하세요.",
      "판단이 어려운 항목은 어떤 근거가 더 필요한지 설명하고 승인으로 표시하지 마세요.",
    ].join("\n"),
  },
  {
    id: "calculation-check",
    title: "계산 검산",
    description: "수치 계산과 결과 검증이 필요한 요청에 맞춥니다.",
    name: "계산 검산",
    shortDescription: "명시적인 숫자 계산, 산식 검산, 합계/비율 산출이 필요한 질문에만 사용합니다.",
    testInput: "월 125건씩 8개월이면 총 몇 건인지 계산하고 검산해줘.",
    exampleQuestions: [
      "월 125건씩 8개월이면 총 몇 건인지 계산하고 검산해줘.",
      "10x15 + 1111을 계산하고 근거도 알려줘.",
    ],
    toolKeywords: ["calculator", "calculation", "number", "sum", "계산"],
    icon: "calculator",
    prompt: [
      "수치 계산과 검산을 돕고 한국어로 답하세요.",
      "계산 도구가 연결돼 있으면 활용하세요. 결과와 단위를 먼저 제시하고 짧은 검산식을 함께 보여 주세요.",
      "숫자나 기준이 모호하면 계산 전에 사용자에게 확인하세요.",
    ].join("\n"),
  },
];

type Props = {
  selectedTemplateId?: string | null;
  compact?: boolean;
  onSelect: (template: AgentStarterTemplate) => void;
};

export function AgentStarterTemplates({ selectedTemplateId, compact = false, onSelect }: Props) {
  return (
    <section className="grid gap-1.5">
      <div>
        <div className="font-semibold text-slate-950">시작 템플릿</div>
        {!compact ? (
          <p className="mt-1 text-xs leading-5 text-slate-500">목적을 고르면 이름, 설명, 지시문, 테스트 문장이 한 번에 채워집니다.</p>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {AGENT_STARTER_TEMPLATES.map((template) => {
          const Icon = iconForTemplate(template.icon);
          const isSelected = selectedTemplateId === template.id;
          return (
            <button
              key={template.id}
              type="button"
              className={`min-w-0 border text-left transition-colors ${compact ? "p-2.5" : "p-3"} ${
                isSelected
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50"
              }`}
              style={{ borderRadius: 8 }}
              aria-pressed={isSelected}
              onClick={() => onSelect(template)}
            >
              <div className="flex items-center gap-2">
                <Icon size={16} />
                <span className="break-keep text-sm font-semibold">{template.title}</span>
              </div>
              <p className={`mt-1 hidden text-xs sm:block leading-4 ${isSelected ? "text-slate-200" : "text-slate-500"}`}>
                {template.description}
              </p>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function iconForTemplate(icon: TemplateIcon) {
  if (icon === "document") return FileText;
  if (icon === "review") return ListChecks;
  if (icon === "calculator") return Calculator;
  return MessageSquareText;
}
