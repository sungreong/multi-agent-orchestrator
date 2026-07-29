import { CopyPlus, FileText, RotateCcw, X } from "lucide-react";
import type { FormEvent, ReactNode } from "react";
import type { Agent, AgentVersion } from "../types/domain";

type Props = {
  agent: Agent;
  version: AgentVersion;
  name: string;
  includeDocuments: boolean;
  cloning: boolean;
  onNameChange: (value: string) => void;
  onIncludeDocumentsChange: (value: boolean) => void;
  onClose: () => void;
  onConfirm: () => void;
};

export function AgentCloneModal({
  agent,
  version,
  name,
  includeDocuments,
  cloning,
  onNameChange,
  onIncludeDocumentsChange,
  onClose,
  onConfirm,
}: Props) {
  const documentCount = version.prompt_assets.length;
  const ragDocumentCount = version.prompt_assets.filter((asset) => asset.usage_mode === "rag").length;
  const canIncludeDocuments = documentCount > 0;
  const canConfirm = Boolean(name.trim()) && !cloning;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canConfirm) onConfirm();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button className="absolute inset-0 cursor-default bg-slate-950/25" aria-label="복제 창 닫기" onClick={onClose} />
      <form
        className="relative grid w-full max-w-2xl gap-4 border border-slate-200 bg-white p-4 shadow-xl"
        style={{ borderRadius: 8 }}
        role="dialog"
        aria-modal="true"
        aria-label="에이전트 복제"
        onSubmit={submit}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-950">
              <CopyPlus size={16} /> 에이전트 복제
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {agent.name}의 설정, 모델, 대표 질문, 툴 구성을 새 초안으로 가져옵니다.
            </p>
          </div>
          <button className="button h-8 w-8 px-0" type="button" aria-label="닫기" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <label>
          <div className="text-xs font-medium uppercase text-slate-500">새 초안 이름</div>
          <input
            className="input mt-1"
            value={name}
            maxLength={255}
            placeholder="복제본 이름"
            onChange={(event) => onNameChange(event.target.value)}
          />
        </label>

        <div className="grid gap-2 sm:grid-cols-2">
          <CloneOption
            active={!includeDocuments}
            icon={<RotateCcw size={16} />}
            title="문서 비우기"
            description="지시문과 일반 툴만 복제하고, RAG/Grep 문서 툴은 제외합니다."
            meta="불필요한 검색 메모리 없이 시작"
            onClick={() => onIncludeDocumentsChange(false)}
          />
          <CloneOption
            active={includeDocuments && canIncludeDocuments}
            disabled={!canIncludeDocuments}
            icon={<FileText size={16} />}
            title="문서까지 복제"
            description="등록 문서를 새 파일로 복사하고 RAG 인덱스를 새로 만듭니다."
            meta={canIncludeDocuments ? `문서 ${documentCount}개 · RAG ${ragDocumentCount}개` : "복제할 문서 없음"}
            onClick={() => canIncludeDocuments && onIncludeDocumentsChange(true)}
          />
        </div>

        <div className="border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600" style={{ borderRadius: 6 }}>
          복제본은 항상 내 비공개 초안으로 생성됩니다. 문서를 비우면 기존 문서 청크와 검색 인덱스는 따라오지 않습니다.
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3">
          <button className="button" type="button" onClick={onClose}>
            취소
          </button>
          <button className="button button-primary min-w-36 justify-center" type="submit" disabled={!canConfirm}>
            <CopyPlus size={16} /> {cloning ? "복제 중" : "복제 초안 생성"}
          </button>
        </div>
      </form>
    </div>
  );
}

function CloneOption({
  active,
  disabled,
  icon,
  title,
  description,
  meta,
  onClick,
}: {
  active: boolean;
  disabled?: boolean;
  icon: ReactNode;
  title: string;
  description: string;
  meta: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`min-h-32 border p-3 text-left transition ${
        active ? "border-slate-900 bg-slate-50 ring-1 ring-slate-900" : "border-slate-200 bg-white hover:bg-slate-50"
      } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
      style={{ borderRadius: 8 }}
      type="button"
      disabled={disabled}
      onClick={onClick}
    >
      <div className="flex items-start gap-2">
        <span className={`mt-0.5 ${active ? "text-slate-950" : "text-slate-500"}`}>{icon}</span>
        <span className="min-w-0">
          <span className="block font-semibold text-slate-950">{title}</span>
          <span className="mt-1 block text-xs leading-5 text-slate-500">{description}</span>
          <span className="mt-3 inline-flex border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600" style={{ borderRadius: 999 }}>
            {meta}
          </span>
        </span>
      </div>
    </button>
  );
}
