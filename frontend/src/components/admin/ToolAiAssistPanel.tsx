import { Braces, Code2, Wand2 } from "lucide-react";
import { CompactDetails } from "./ToolEditorSupport";
import type { ToolAiAssistTarget } from "./toolAuthoringAssist";

type Props = {
  target: ToolAiAssistTarget;
  instruction: string;
  script: string;
  output: string;
  pending: boolean;
  onTargetChange: (target: ToolAiAssistTarget) => void;
  onInstructionChange: (value: string) => void;
  onRequest: () => void;
  onApply: () => void;
};

export function ToolAiAssistPanel({
  target,
  instruction,
  script,
  output,
  pending,
  onTargetChange,
  onInstructionChange,
  onRequest,
  onApply,
}: Props) {
  const isSchemaTarget = target === "schema";
  const summary = pending
    ? isSchemaTarget ? "스키마 검토 중" : "코드 검토 중"
    : output
      ? isSchemaTarget ? "스키마 수정안 도착" : "코드 수정안 도착"
      : isSchemaTarget ? "입력 스키마 개선" : "코드 개선";
  const emptyCopy = isSchemaTarget
    ? "스키마 생성 Agent와 코드 작성 Agent가 현재 함수 인자와 schema를 함께 보고 input_schema_json 개선안을 만듭니다."
    : "스키마 생성 Agent와 코드 작성 Agent가 현재 코드, validation 결과, runtime package catalog를 함께 보고 script_code 수정안을 만듭니다.";
  return (
    <CompactDetails
      key={pending || output ? "tool-ai-active" : "tool-ai-empty"}
      title="스키마/코드 Agent"
      summary={summary}
      defaultOpen={Boolean(output) || pending}
      icon={<Wand2 size={15} />}
    >
      <div className="grid gap-2 text-xs">
        <div className="grid grid-cols-2 overflow-hidden border border-slate-200 bg-white" style={{ borderRadius: 6 }}>
          {[
            { value: "code" as const, label: "코드 개선", icon: Code2 },
            { value: "schema" as const, label: "입력 스키마", icon: Braces },
          ].map((option) => {
            const Icon = option.icon;
            const active = target === option.value;
            return (
              <button
                key={option.value}
                className={`inline-flex min-w-0 items-center justify-center gap-1 px-2 py-1.5 font-medium transition-colors ${
                  active ? "bg-slate-950 text-white" : "bg-white text-slate-600 hover:bg-slate-50"
                }`}
                type="button"
                aria-pressed={active}
                disabled={pending}
                onClick={() => onTargetChange(option.value)}
              >
                <Icon size={13} /> <span className="truncate">{option.label}</span>
              </button>
            );
          })}
        </div>
        <label className="grid gap-1">
          <span className="text-xs font-semibold text-slate-600">원하는 방향</span>
          <textarea
            className="input min-h-20 resize-y bg-white text-xs leading-5"
            value={instruction}
            disabled={pending}
            placeholder={
              isSchemaTarget
                ? "예: metadata는 선택값으로 두고, input 설명은 사용자가 입력한 원문이라는 점을 명확히 써줘."
                : "예: 빈 입력 방어를 더 명확히 하고, 반환값은 content/length/metadata만 유지해줘."
            }
            onChange={(event) => onInstructionChange(event.target.value)}
          />
        </label>
        {output ? (
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words border border-slate-200 bg-slate-50 p-2 leading-5 text-slate-700" style={{ borderRadius: 6 }}>
            {output}
          </pre>
        ) : (
          <div className="border border-slate-200 bg-slate-50 p-2 leading-5 text-slate-600" style={{ borderRadius: 6 }}>
            {emptyCopy}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          <button className="button h-8 text-xs" disabled={!script.trim() || pending} onClick={onRequest}>
            <Wand2 size={13} /> {output ? "다시 요청" : isSchemaTarget ? "스키마 초안 생성" : "코드 초안 생성"}
          </button>
          <button className="button button-primary h-8 text-xs" disabled={!output || pending} onClick={onApply}>
            {isSchemaTarget ? "스키마 비교" : "코드 비교"}
          </button>
        </div>
      </div>
    </CompactDetails>
  );
}
