import { Copy, Pencil, Power, Trash2 } from "lucide-react";
import type { ModelProfile } from "../../types/domain";
import { StatusBadge } from "./AdminUi";

type Props = {
  profiles: ModelProfile[];
  busy: boolean;
  pinned: (id: string) => number;
  edit: (id: string) => void;
  copy: (profile: ModelProfile) => void;
  activate: (id: string) => void;
  remove: (id: string) => void;
};

export function ModelProfileList({ profiles, busy, pinned, edit, copy, activate, remove }: Props) {
  return <ul className="min-w-0 divide-y divide-slate-200 rounded-xl border bg-white empty:hidden">
    {profiles.map(p => {
      const count = pinned(p.id);
      const lock = p.is_active ? "같은 유형의 기본 모델을 먼저 교체하세요." :
        count ? "배포 모델 고정을 먼저 해제하세요." : "";
      const credentials = p.has_api_key ? "저장된 키" : p.api_key_env_name || "서버 기본값";
      return <li key={p.id} className="grid min-w-0 items-center gap-3 p-4 text-sm xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <button className="truncate text-left font-semibold hover:underline" onClick={() => edit(p.id)}>{p.name}</button>
            {p.is_active && <StatusBadge tone="green">{p.model_type === "chat" ? "채팅 기본" : "검색 기본"}</StatusBadge>}
            {p.status === "inactive" && <StatusBadge tone="slate">사용 중지</StatusBadge>}
            {count > 0 && <StatusBadge tone="sky">배포 {count}건 고정</StatusBadge>}
          </div>
          <p className="mt-1 break-all text-xs text-slate-600">{p.model_type === "chat" ? "채팅" : "문서 검색"} · {p.provider} / {p.model_name}</p>
        </div>
        <div className="min-w-0 text-xs leading-5 text-slate-600">
          <p className="break-words">{p.model_type === "chat"
            ? `응답 다양성 ${p.temperature ?? "기본"} · 최대 토큰 ${p.max_output_tokens ?? "기본"}`
            : `분할 ${p.rag_chunk_chars ?? "기본"} · 겹침 ${p.rag_chunk_overlap_chars ?? "기본"} · 검색 ${p.rag_top_k ?? "기본"}`}</p>
          <p className="truncate" title={credentials}>{credentials} · {new Date(p.updated_at).toLocaleDateString("ko-KR")} 수정</p>
        </div>
        <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-center gap-1">
          <button className="button h-9 text-xs" onClick={() => edit(p.id)}><Pencil size={14}/>편집</button>
          <button className="button h-9 text-xs" disabled={p.status !== "active" || p.is_active} onClick={() => activate(p.id)}>
            <Power size={14}/>{p.is_active ? "기본 사용 중" : "기본 지정"}
          </button>
          <button className="button h-9 w-9" title="직접 저장한 키 제외하고 복제" aria-label={p.name + " 복제"} onClick={() => copy(p)}><Copy size={15}/></button>
          <button className="button h-9 w-9 text-rose-700" title={lock || "프로필 삭제"} aria-label={p.name + " 삭제"}
            disabled={!!lock} onClick={() => remove(p.id)}><Trash2 size={15}/></button>
        </fieldset>
      </li>;
    })}
  </ul>;
}
