import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { apiFetch } from "../../api/client";
import { listModelProfiles } from "../../api/endpoints";
import type { Agent } from "../../types/domain";

type Pin = { revision: string; profile_id?: string; provider?: string; model_name?: string };
const path = "/api/admin/release-models";

export function ReleaseModels({ agents }: { agents: Agent[] }) {
  const profiles = useQuery({ queryKey: ["model-profiles"], queryFn: listModelProfiles });
  const pins = useQuery({ queryKey: ["release-models"], queryFn: () => apiFetch<Record<string, Pin>>(path) });
  const [selected, setSelected] = useState<Record<string, string | null>>({});
  const [target, setTarget] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const options = (profiles.data ?? []).filter(p => p.model_type === "chat" && p.status === "active");
  const active = options.find(p => p.is_active);
  const next = options.find(p => p.id === target);
  const rows = agents.flatMap(agent => {
    const version = agent.versions.find(v => v.id === agent.current_published_version_id);
    if (agent.status !== "published" || !version) return [];
    const pin = pins.data?.[version.id];
    const pinned = !!pin?.profile_id;
    const actual = pinned ? options.find(p => p.id === pin.profile_id &&
      p.model_name === pin.model_name && p.provider === pin.provider) : active;
    const declared = version.model_provider + "/" + version.model_name;
    const effective = actual ? actual.provider + "/" + actual.model_name : pinned ? "사용 불가 · " + pin.model_name : declared;
    return [{ id: version.id, revision: pin?.revision ?? null, label: agent.name + " v" + version.version_number,
      declared, effective, pinned, changed: declared !== effective }];
  });
  const visible = rows.filter(r => !onlyChanged || r.changed);
  const checked = visible.filter(r => selected[r.id] === r.revision);
  const destination = next ? next.name + " · " + next.provider + "/" + next.model_name : "전역 설정 따르기";
  async function apply() {
    if (!window.confirm(checked.map(r => r.label + " · " + r.effective).join("\n") + "\n→ " + destination + " 적용")) return;
    setBusy(true);
    try {
      await apiFetch(path, { method: "PUT", body: JSON.stringify({
        versions: Object.fromEntries(checked.map(r => [r.id, r.revision])), profile_id: next?.id ?? null,
        provider: next?.provider, model_name: next?.model_name,
      }) });
      setMessage(checked.length + "건에 적용했습니다.");
      setSelected({});
    } catch (error) { setMessage(String(error)); }
    finally {
      await Promise.all([pins.refetch(), profiles.refetch()]);
      setBusy(false);
    }
  }
  if (pins.isError || profiles.isError) return <p role="alert">게시 모델 설정을 불러오지 못했습니다.</p>;
  if (!pins.data || !profiles.data) return <p>게시 모델 조회 중…</p>;
  return <section className="panel mb-4 grid gap-3 p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">게시 모델 점검 · 불일치 {rows.filter(r => r.changed).length} / {rows.length}건</h3>
      <label><input type="checkbox" checked={onlyChanged} onChange={e => { setOnlyChanged(e.target.checked); setSelected({}); }} /> 불일치만 보기</label>
    </div>
    <p className="text-xs text-slate-600">선택한 게시 버전의 다음 실행부터 적용됩니다. 새 버전을 게시하면 전역 설정을 따릅니다. 고정 프로필이 중단되면 교체하거나 고정을 해제하세요.</p>
    <fieldset disabled={busy} className="grid min-w-0 gap-3">
      <div className="max-h-72 overflow-auto">
        <table className="w-full text-left">
          <thead><tr><th>에이전트</th><th>배포 모델</th><th>실행 모델</th><th>정책</th></tr></thead>
          <tbody>{visible.map(row => <tr key={row.id} className="border-t">
            <td className="py-2 pr-2"><label><input type="checkbox" checked={selected[row.id] === row.revision}
              onChange={e => {
                const updated = { ...selected };
                if (e.target.checked) updated[row.id] = row.revision;
                else delete updated[row.id];
                setSelected(updated);
              }} /> {row.label}</label></td>
            <td>{row.declared}</td><td className={row.changed ? "font-semibold text-amber-800" : ""}>{row.effective}</td>
            <td>{row.pinned ? "고정" : "전역"}</td>
          </tr>)}</tbody>
        </table>
        {!visible.length && <p className="py-3">표시할 게시 버전이 없습니다.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <select aria-label="적용할 모델" className="input min-w-0 flex-1" value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">모델 정책 선택</option>
          <option value="global">고정 해제 · 전역 설정 따르기 ({active?.model_name ?? "배포 모델"})</option>
          {options.map(p => <option value={p.id} key={p.id}>고정 · {p.name} · {p.provider}/{p.model_name}</option>)}
        </select>
        <button className="button button-primary" onClick={apply}
          disabled={!checked.length || checked.length > 50 || (!next && target !== "global")}>
          {busy ? "적용 중…" : checked.length + "건 적용 (최대 50건)"}
        </button>
      </div>
    </fieldset>
    <p role="status">{message}</p>
  </section>;
}
