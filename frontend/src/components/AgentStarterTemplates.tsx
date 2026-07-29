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
      "You are an enterprise knowledge assistant.",
      "Answer in Korean unless the user asks otherwise.",
      "Use attached context and available tools as evidence before answering.",
      "If evidence is missing, say what is missing and ask one focused follow-up question.",
      "Keep answers concise, practical, and easy to act on.",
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
      "You are a document-grounded assistant for internal work.",
      "Answer in Korean.",
      "Prefer facts from uploaded documents or retrieval tools.",
      "When documents disagree or are insufficient, clearly state the limitation.",
      "Return a short answer first, then include supporting details when useful.",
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
      "You are a careful enterprise review assistant.",
      "Answer in Korean.",
      "Check the user input against explicit requirements, policies, and available context.",
      "Return a Markdown checklist with pass, warning, and missing items.",
      "Do not approve ambiguous items without naming the missing evidence.",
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
      "You are a calculation and verification assistant.",
      "Answer in Korean.",
      "Use available calculation tools for arithmetic when possible.",
      "Show the final number and the short verification formula.",
      "If inputs are ambiguous, ask for the missing value before calculating.",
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
      <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-4">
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
              onClick={() => onSelect(template)}
            >
              <div className="flex items-center gap-2">
                <Icon size={16} />
                <span className="truncate text-sm font-semibold">{template.title}</span>
              </div>
              <p className={`mt-1 line-clamp-2 text-xs leading-4 ${isSelected ? "text-slate-200" : "text-slate-500"}`}>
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
