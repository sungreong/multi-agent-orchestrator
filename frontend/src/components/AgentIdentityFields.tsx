import { HelpLabel } from "./ContextHelp";

type Props = {
  name: string;
  description: string;
  disabled?: boolean;
  compact?: boolean;
  namePlaceholder?: string;
  descriptionPlaceholder?: string;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
};

const DESCRIPTION_MAX_LENGTH = 500;

export function AgentIdentityFields({
  name,
  description,
  disabled = false,
  compact = false,
  namePlaceholder = "예: 변경 절차 도우미 에이전트",
  descriptionPlaceholder = "예: 정책 절차, 승인 상태, 검토 마감 질문에 답합니다. 계산이나 문서 작성 요청에는 사용하지 않습니다.",
  onNameChange,
  onDescriptionChange,
}: Props) {
  return (
    <div className="grid gap-3">
      <label className="grid gap-1">
        <HelpLabel label="이름" guideKey="studio.agent.name" />
        <input
          className="input"
          disabled={disabled}
          placeholder={namePlaceholder}
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
        />
      </label>
      <label className="grid gap-1">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <HelpLabel label="설명" guideKey="studio.agent.description" />
          <span className="text-[11px] tabular-nums text-slate-400">
            {description.length}/{DESCRIPTION_MAX_LENGTH}
          </span>
        </span>
        <textarea
          className={`input resize-y leading-5 ${compact ? "min-h-20" : "min-h-28"}`}
          disabled={disabled}
          maxLength={DESCRIPTION_MAX_LENGTH}
          placeholder={descriptionPlaceholder}
          value={description}
          onChange={(event) => onDescriptionChange(event.target.value)}
        />
        <span className="text-xs leading-5 text-slate-500">
          이 설명은 멀티에이전트 플래너가 어떤 에이전트를 호출할지 판단할 때 우선 참고합니다. 언제 사용해야 하는지,
          다루는 업무 범위, 호출하지 말아야 할 요청을 구체적으로 적어주세요.
        </span>
      </label>
    </div>
  );
}
