import { BookOpen, Code2, Database, FlaskConical, Route, Send, SlidersHorizontal, UserRound, Wrench } from "lucide-react";
import type { ReactNode } from "react";

export type AgentRegistrationMode = "user" | "developer";

type ModeToggleProps = {
  mode: AgentRegistrationMode;
  canUseDeveloperMode: boolean;
  onChange: (mode: AgentRegistrationMode) => void;
};

export function AgentModeToggle({ mode, canUseDeveloperMode, onChange }: ModeToggleProps) {
  if (!canUseDeveloperMode) {
    return (
      <span className="inline-flex h-9 items-center gap-2 border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-600" style={{ borderRadius: 8 }}>
        <UserRound size={15} /> 심플 작성
      </span>
    );
  }

  return (
    <div className="inline-flex h-9 border border-slate-200 bg-slate-50 p-1" style={{ borderRadius: 8 }}>
      <ModeButton active={mode === "user"} icon={<UserRound size={14} />} label="심플 작성" onClick={() => onChange("user")} />
      <ModeButton active={mode === "developer"} icon={<Code2 size={14} />} label="심화 설계" onClick={() => onChange("developer")} />
    </div>
  );
}

export function AgentSetupGuide({ mode, isAdmin = false }: { mode: AgentRegistrationMode; isAdmin?: boolean }) {
  const steps = mode === "developer" ? developerSteps : userSteps;
  return (
    <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 font-semibold text-slate-950">
          <Route size={16} />
          {mode === "developer" ? "심화 설계 흐름" : "심플 작성 흐름"}
        </div>
        <span className="text-xs text-slate-500">
          {isAdmin ? "빠른 초안과 상세 설계를 전환합니다." : "먼저 목적을 정하고 샘플 질문으로 검증합니다."}
        </span>
      </div>
      <div className="mt-3 grid gap-2 md:grid-cols-5">
        {steps.map((step, index) => {
          const Icon = step.icon;
          return (
            <div key={step.label} className="min-w-0 border border-slate-100 bg-slate-50/70 p-2" style={{ borderRadius: 6 }}>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center bg-slate-900 text-[11px] text-white" style={{ borderRadius: 999 }}>
                  {index + 1}
                </span>
                <Icon size={14} />
                <span className="truncate">{step.label}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{step.detail}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ModelSummaryCard({
  provider,
  modelName,
  temperature,
  maxTokens,
  compact = false,
}: {
  provider: string;
  modelName: string;
  temperature: number;
  maxTokens: number;
  compact?: boolean;
}) {
  return (
    <div className={`border border-slate-200 bg-white ${compact ? "p-2.5" : "p-3"}`} style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 font-semibold text-slate-900">
          <SlidersHorizontal size={15} /> 운영 모델
        </div>
        {!compact ? <span className="text-xs text-slate-500">상세 값은 개발자 모드에서 조정</span> : null}
      </div>
      <div className={`${compact ? "mt-1.5" : "mt-2"} grid gap-2 text-sm sm:grid-cols-2`}>
        <ModelMeta label="Provider" value={provider || "-"} />
        <ModelMeta label="Model" value={modelName || "-"} />
        <ModelMeta label="온도" value={temperature.toString()} />
        <ModelMeta label="최대 토큰" value={maxTokens.toString()} />
      </div>
    </div>
  );
}

function ModeButton({ active, icon, label, onClick }: { active: boolean; icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`inline-flex h-7 items-center gap-1.5 px-2 text-xs font-medium ${
        active ? "bg-white text-slate-950 shadow-sm" : "text-slate-500 hover:text-slate-950"
      }`}
      style={{ borderRadius: 6 }}
      onClick={onClick}
    >
      {icon}
      {label}
    </button>
  );
}

function ModelMeta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border border-slate-100 bg-slate-50 px-2 py-1.5" style={{ borderRadius: 6 }}>
      <div className="text-[11px] font-semibold uppercase tracking-normal text-slate-500">{label}</div>
      <div className="truncate text-xs font-medium text-slate-800">{value}</div>
    </div>
  );
}

const userSteps = [
  { label: "목적", detail: "한 문장 목표와 노출 설명만 먼저 정합니다.", icon: UserRound },
  { label: "지시문", detail: "답변 기준과 모를 때의 행동만 적습니다.", icon: BookOpen },
  { label: "문서", detail: "참고할 파일이나 지식 문서를 붙입니다.", icon: Database },
  { label: "기능", detail: "계산, 검색, 체크리스트 같은 툴을 고릅니다.", icon: Wrench },
  { label: "테스트", detail: "샘플 질문으로 바로 실행 가능성을 봅니다.", icon: Send },
];

const developerSteps = [
  { label: "스펙", detail: "시스템 프롬프트와 모델 파라미터를 명시합니다.", icon: Code2 },
  { label: "컨텍스트", detail: "문서 모드, RAG 인덱스, 지식 범위를 점검합니다.", icon: Database },
  { label: "툴", detail: "툴 입력 계약과 실행 결과를 검증합니다.", icon: Wrench },
  { label: "런타임", detail: "모델, 온도, 토큰, 오류 처리를 확인합니다.", icon: SlidersHorizontal },
  { label: "검증", detail: "Trace, 테스트 실행, 배포 기준을 확인합니다.", icon: FlaskConical },
];
