import { CalendarClock, Pause, Play, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiFetch } from "../api/client";
import type { AgentCard } from "../types/domain";

type Schedule = {
  id: string;
  name: string;
  input_message: string;
  agent_names: string[];
  kind: "interval" | "daily";
  interval_minutes: number | null;
  time_of_day: string | null;
  weekdays: number[];
  timezone: string;
  status: "active" | "paused";
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: "success" | "failed" | "blocked" | null;
  last_error: string;
  last_session_id: string | null;
  consecutive_failures: number;
};

type ScheduleList = {
  items: Schedule[];
  max_schedules: number;
  min_interval_minutes: number;
  max_interval_minutes: number;
};

const WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"];
const FALLBACK_ZONES = ["Asia/Seoul", "Asia/Tokyo", "America/New_York", "Europe/London", "UTC"];
const STATUS_LABEL: Record<string, string> = { success: "성공", failed: "실패", blocked: "차단됨" };

function browserZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function zoneOptions(current: string) {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  const zones = supported ? supported("timeZone") : FALLBACK_ZONES;
  return Array.from(new Set([current, ...zones, "UTC"]));
}

// 서버(SQLite)가 타임존 없는 UTC 문자열을 줄 수 있어 UTC 로 간주한다.
function parseUtc(value: string) {
  return new Date(/([zZ]|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value}Z`);
}

function formatIn(value: string | null, timeZone: string) {
  if (!value) return "-";
  try {
    return new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone }).format(
      parseUtc(value),
    );
  } catch {
    return parseUtc(value).toLocaleString("ko-KR");
  }
}

function describeCadence(item: Schedule) {
  if (item.kind === "interval") {
    const minutes = item.interval_minutes ?? 0;
    return minutes % 60 === 0 ? `${minutes / 60}시간마다` : `${minutes}분마다`;
  }
  const days = item.weekdays.length === 0 || item.weekdays.length === 7
    ? "매일"
    : `매주 ${item.weekdays.map((day) => WEEKDAYS[day]).join("·")}`;
  return `${days} ${item.time_of_day} (${item.timezone})`;
}

export function RunSchedules({ agents, selected }: { agents: AgentCard[]; selected: AgentCard[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ScheduleList | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [versionIds, setVersionIds] = useState<string[]>([]);
  const [kind, setKind] = useState<"interval" | "daily">("daily");
  const [intervalHours, setIntervalHours] = useState(24);
  const [timeOfDay, setTimeOfDay] = useState("09:00");
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [timezone, setTimezone] = useState(browserZone);

  const zones = useMemo(() => zoneOptions(timezone), [timezone]);
  const minHours = Math.ceil((list?.min_interval_minutes ?? 60) / 60);
  const maxHours = Math.floor((list?.max_interval_minutes ?? 10080) / 60);
  const atLimit = list ? list.items.length >= list.max_schedules : false;

  const load = useCallback(async () => {
    try {
      setList(await apiFetch<ScheduleList>("/api/run-schedules"));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "스케줄을 불러오지 못했습니다.");
    }
  }, []);

  useEffect(() => {
    if (open) { dialog.current?.showModal(); void load(); }
  }, [open, load]);



  function toggleAgent(versionId: string) {
    setVersionIds((current) =>
      current.includes(versionId) ? current.filter((id) => id !== versionId) : [...current, versionId],
    );
  }

  function toggleWeekday(day: number) {
    setWeekdays((current) => (current.includes(day) ? current.filter((item) => item !== day) : [...current, day]));
  }

  const canSave =
    !saving && !atLimit && name.trim() && message.trim() && versionIds.length > 0 && versionIds.length <= 5;

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      await apiFetch("/api/run-schedules", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          input_message: message.trim(),
          selected_agent_version_ids: versionIds,
          kind,
          interval_minutes: kind === "interval" ? intervalHours * 60 : null,
          time_of_day: kind === "daily" ? timeOfDay : null,
          weekdays: kind === "daily" ? weekdays : [],
          timezone,
        }),
      });
      setName("");
      setMessage("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "스케줄을 만들지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(item: Schedule) {
    setBusyId(item.id);
    try {
      await apiFetch(`/api/run-schedules/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: item.status === "active" ? "paused" : "active" }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "상태를 바꾸지 못했습니다.");
    } finally {
      setBusyId("");
    }
  }

  async function remove(item: Schedule) {
    if (!window.confirm(`"${item.name}" 스케줄을 삭제할까요? 이미 생성된 대화는 유지됩니다.`)) return;
    setBusyId(item.id);
    try {
      await apiFetch(`/api/run-schedules/${item.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "스케줄을 삭제하지 못했습니다.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <>
      <button className="chat-action" title="예약 실행" aria-label="예약 실행" aria-haspopup="dialog" type="button" onClick={() => { setVersionIds(selected.map((agent) => agent.version_id)); setOpen(true); }}>
        <CalendarClock size={18} />
      </button>
      {open && (
        <dialog ref={dialog} onClose={() => setOpen(false)} aria-label="예약 실행"
          className="m-auto max-h-[90dvh] w-[min(94vw,768px)] overflow-y-auto rounded-lg bg-white p-4 shadow-xl backdrop:bg-slate-950/40">
          <div className="grid min-w-0 gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-2 text-sm font-semibold text-slate-950">
                  <CalendarClock size={16} /> 예약 실행
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  매번 내 계정으로 새 대화를 시작합니다. 예약에는 기본 실행 설정이 적용되며 현재 채팅의 비용 한도는 적용되지 않습니다.
                </p>
              </div>
              <button className="button h-8 w-8 px-0" type="button" aria-label="닫기" onClick={() => setOpen(false)}>
                <X size={15} />
              </button>
            </div>

            {error && (
              <div className="border border-red-200 bg-red-50 p-2 text-sm text-red-700" role="alert" style={{ borderRadius: 6 }}>
                {error}
              </div>
            )}

            <form className="grid gap-3 border border-slate-200 p-3" style={{ borderRadius: 8 }} onSubmit={create}>
              <div className="text-sm font-semibold text-slate-950">새 스케줄</div>
              <label>
                <div className="text-xs font-medium text-slate-500">이름</div>
                <input className="input mt-1" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                <div className="text-xs font-medium text-slate-500">질문 (최대 8000자)</div>
                <textarea
                  className="input mt-1 min-h-20"
                  value={message}
                  maxLength={8000}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </label>
              <fieldset>
                <legend className="text-xs font-medium text-slate-500">에이전트 (1~5개)</legend>
                <div className="mt-1 flex flex-wrap gap-2">
                  {agents.length === 0 && (
                    <span className="text-sm text-slate-500">채팅에서 에이전트를 먼저 선택하세요.</span>
                  )}
                  {agents.map((agent) => (
                    <label
                      key={agent.version_id}
                      className="inline-flex items-center gap-1 border border-slate-200 px-2 py-1 text-sm"
                      style={{ borderRadius: 999 }}
                    >
                      <input
                        type="checkbox"
                        checked={versionIds.includes(agent.version_id)}
                        onChange={() => toggleAgent(agent.version_id)}
                      />
                      {agent.name}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  <div className="text-xs font-medium text-slate-500">반복 방식</div>
                  <select className="input mt-1" value={kind} onChange={(e) => setKind(e.target.value as "interval" | "daily")}>
                    <option value="daily">정해진 시각 (매일/요일 지정)</option>
                    <option value="interval">일정 간격</option>
                  </select>
                </label>
                <label>
                  <div className="text-xs font-medium text-slate-500">타임존</div>
                  <select className="input mt-1" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                    {zones.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone}
                        {zone === browserZone() ? " (내 브라우저)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {kind === "interval" ? (
                <label>
                  <div className="text-xs font-medium text-slate-500">
                    간격 (시간, {minHours}~{maxHours})
                  </div>
                  <input
                    className="input mt-1 w-32"
                    type="number"
                    min={minHours}
                    max={maxHours}
                    value={intervalHours}
                    onChange={(e) => setIntervalHours(Number(e.target.value))}
                  />
                </label>
              ) : (
                <div className="grid gap-2">
                  <label>
                    <div className="text-xs font-medium text-slate-500">실행 시각 ({timezone} 기준)</div>
                    <input
                      className="input mt-1 w-40"
                      type="time"
                      value={timeOfDay}
                      onChange={(e) => setTimeOfDay(e.target.value)}
                    />
                  </label>
                  <div>
                    <div className="text-xs font-medium text-slate-500">요일 (선택 없으면 매일)</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {WEEKDAYS.map((label, day) => (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={weekdays.includes(day)}
                          className={`h-8 w-8 border text-sm ${
                            weekdays.includes(day) ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200"
                          }`}
                          style={{ borderRadius: 6 }}
                          onClick={() => toggleWeekday(day)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500">
                  {atLimit ? `스케줄은 최대 ${list?.max_schedules}개까지 만들 수 있습니다.` : "생성 즉시 활성화됩니다."}
                </span>
                <button className="button button-primary" type="submit" disabled={!canSave}>
                  <Plus size={16} /> {saving ? "생성 중" : "스케줄 생성"}
                </button>
              </div>
            </form>

            <div className="grid gap-2">
              <div className="text-sm font-semibold text-slate-950">내 스케줄 {list ? `(${list.items.length})` : ""}</div>
              {list && list.items.length === 0 && <p className="text-sm text-slate-500">등록된 스케줄이 없습니다.</p>}
              {list?.items.map((item) => (
                <div key={item.id} className="grid gap-1 border border-slate-200 p-3 text-sm" style={{ borderRadius: 8 }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-950">{item.name}</span>
                      <span className="ml-2 text-xs text-slate-500">{item.status === "active" ? "활성" : "일시정지"}</span>
                    </div>
                    <div className="flex gap-1">
                      <button
                        className="button h-8 px-2"
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void toggleStatus(item)}
                      >
                        {item.status === "active" ? <Pause size={14} /> : <Play size={14} />}
                        {item.status === "active" ? "일시정지" : "재개"}
                      </button>
                      <button
                        className="button h-8 px-2"
                        type="button"
                        aria-label={`${item.name} 삭제`}
                        disabled={busyId === item.id}
                        onClick={() => void remove(item)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  <div className="text-slate-600">
                    {describeCadence(item)} · {item.agent_names.join(", ") || "에이전트"}
                  </div>
                  <div className="truncate text-slate-500">{item.input_message}</div>
                  <div className="text-xs text-slate-500">
                    다음 실행: {item.status === "active" ? formatIn(item.next_run_at, item.timezone) : "-"}
                    {item.timezone !== browserZone() && item.status === "active" && item.next_run_at
                      ? ` (내 시간 ${formatIn(item.next_run_at, browserZone())})`
                      : ""}
                  </div>
                  <div className="text-xs text-slate-500">
                    마지막 실행: {formatIn(item.last_run_at, browserZone())}
                    {item.last_status ? ` · ${STATUS_LABEL[item.last_status] ?? item.last_status}` : " · 아직 실행 안 됨"}
                    {item.last_session_id && ` · 채팅 기록의 "[예약] ${item.name}" 대화에서 확인`}
                  </div>
                  {item.last_error && <div className="text-xs text-red-600">{item.last_error}</div>}
                </div>
              ))}
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
