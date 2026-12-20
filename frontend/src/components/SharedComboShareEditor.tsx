import { useState } from "react";
import { isLikelyEmail, parseEmails } from "./sharedCombosApi";
import type { SharedComboShareInput } from "./sharedCombosApi";

type Props = {
  initialEmails?: string[];
  initialDepartment?: boolean;
  busy?: boolean;
  submitLabel: string;
  onSubmit: (share: SharedComboShareInput) => void;
  onCancel?: () => void;
};

/** 수신자 이메일(등록된 사용자)과 부서 공유 여부를 입력받는 폼. */
export function SharedComboShareEditor({
  initialEmails = [],
  initialDepartment = false,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: Props) {
  const [emails, setEmails] = useState(initialEmails.join(", "));
  const [department, setDepartment] = useState(initialDepartment);
  const [error, setError] = useState("");

  function submit() {
    const parsed = parseEmails(emails);
    const invalid = parsed.find((email) => !isLikelyEmail(email));
    if (invalid) {
      setError(`이메일 형식을 확인하세요: ${invalid}`);
      return;
    }
    if (parsed.length > 20) {
      setError("수신자는 최대 20명까지 지정할 수 있어요.");
      return;
    }
    setError("");
    onSubmit({ recipient_emails: parsed, share_department: department });
  }

  return (
    <div className="grid min-w-0 gap-1.5">
      <input
        className="input h-8 min-w-0 text-sm"
        aria-label="공유할 사용자 이메일"
        placeholder="등록된 사용자 이메일 (쉼표로 구분)"
        value={emails}
        onChange={(event) => setEmails(event.target.value)}
      />
      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
        <input type="checkbox" checked={department} onChange={(event) => setDepartment(event.target.checked)} />
        내 부서 구성원 전체와 공유
      </label>
      <div className="text-xs text-slate-500">게시된 에이전트로만 구성된 조합만 공유할 수 있어요.</div>
      {error ? <div className="break-words text-xs text-rose-700" role="alert">{error}</div> : null}
      <div className="flex gap-2">
        <button type="button" className="button h-7 px-2 text-xs" disabled={busy} onClick={submit}>
          {submitLabel}
        </button>
        {onCancel ? (
          <button type="button" className="button h-7 px-2 text-xs" onClick={onCancel}>
            취소
          </button>
        ) : null}
      </div>
    </div>
  );
}
