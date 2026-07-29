import { Plus, Trash2 } from "lucide-react";
import { HelpGuideIcon } from "./ContextHelp";

type Props = {
  questions: string[];
  disabled?: boolean;
  compact?: boolean;
  onChange: (questions: string[]) => void;
};

const MAX_EXAMPLE_QUESTIONS = 3;

export function AgentExampleQuestionsPanel({ questions, disabled = false, compact = false, onChange }: Props) {
  const items = normalizeDraftQuestions(questions);
  const validCount = normalizeQuestions(questions).length;

  function updateQuestion(index: number, value: string) {
    const next = [...items];
    next[index] = value;
    onChange(normalizeDraftQuestions(next));
  }

  function addQuestion() {
    if (items.length >= MAX_EXAMPLE_QUESTIONS) return;
    onChange([...items, ""]);
  }

  function removeQuestion(index: number) {
    const next = items.filter((_, itemIndex) => itemIndex !== index);
    onChange(normalizeDraftQuestions(next));
  }

  return (
    <section className={`grid ${compact ? "gap-2" : "gap-3"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 font-semibold text-slate-950">
            대표 예시 질문 <HelpGuideIcon guideKey="studio.agent.examples" />
          </div>
          <div className="mt-0.5 text-xs text-slate-500">배포 검토와 Hub 안내에 사용할 질문을 1~3개 등록합니다.</div>
        </div>
        <span
          className={`border px-2 py-1 text-xs font-medium ${
            validCount ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700"
          }`}
          style={{ borderRadius: 999 }}
        >
          {validCount}/3
        </span>
      </div>
      <div className="grid gap-2">
        {items.map((question, index) => (
          <label key={index} className="grid gap-1">
            <span className="label">예시 질문 {index + 1}</span>
            <span className="flex min-w-0 gap-2">
              <input
                className="input min-w-0 flex-1"
                disabled={disabled}
                maxLength={300}
                placeholder="예: 이 업무 요청을 어떻게 처리하면 돼?"
                value={question}
                onChange={(event) => updateQuestion(index, event.target.value)}
              />
              <button
                type="button"
                className="button h-9 px-2"
                disabled={disabled || items.length <= 1}
                title="예시 질문 삭제"
                aria-label={`예시 질문 ${index + 1} 삭제`}
                onClick={() => removeQuestion(index)}
              >
                <Trash2 size={14} />
              </button>
            </span>
          </label>
        ))}
      </div>
      <button
        type="button"
        className="button h-9 justify-center"
        disabled={disabled || items.length >= MAX_EXAMPLE_QUESTIONS}
        onClick={addQuestion}
      >
        <Plus size={15} /> 예시 질문 추가
      </button>
    </section>
  );
}

function normalizeQuestions(questions: string[]) {
  const items = questions.map((item) => item.trim()).filter(Boolean);
  return items.slice(0, MAX_EXAMPLE_QUESTIONS);
}

function normalizeDraftQuestions(questions: string[]) {
  const items = questions.slice(0, MAX_EXAMPLE_QUESTIONS);
  return items.length ? items : [""];
}
