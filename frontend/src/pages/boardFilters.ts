import { categories, date, labels, priorities, type Scope, type Ticket } from "./requestBoard";

export const orders = {
  recent: "최근 변경순", newest: "최신 등록순", oldest: "오래된 등록순", activity: "최근 활동순",
  popular: "공감순", comments: "댓글 많은 순", views: "조회수 높은 순", reply: "최근 답변순",
  status: "처리 상태순", progress: "진행률 높은 순", due: "완료 예정일순",
  waiting: "장기 미처리순", priority: "우선순위순",
};
export const periods = { all: "등록 기간 전체", today: "오늘", week: "최근 7일", month: "최근 30일", quarter: "최근 90일", range: "직접 지정" };
export type Order = keyof typeof orders;
export type Area = Scope | "admin";
export type Filters = {
  order: Order; period: keyof typeof periods; start: string; end: string;
  category: string; assignee: string; priority: string; status: string; mine: boolean;
};
export const defaults: Filters = { order: "recent", period: "all", start: "", end: "",
  category: "", assignee: "", priority: "", status: "all", mine: false };

export function allowedOrders(area: Area) {
  return (Object.keys(orders) as Order[]).filter(key => {
    if (key === "priority") return area === "admin";
    if (key === "reply" || key === "waiting") return area !== "public" && area !== "watch";
    if (area === "received") return !["popular", "comments", "views", "progress", "due"].includes(key);
    return true;
  });
}

export function loadFilters(key: string, area: Area): Filters {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "{}");
    return {
      order: allowedOrders(area).includes(raw.order) ? raw.order : "recent",
      status: Object.prototype.hasOwnProperty.call(labels, raw.status) ? raw.status : "all",
      category: Object.prototype.hasOwnProperty.call(categories, raw.category) ? raw.category : "",
      priority: area === "admin" && Object.prototype.hasOwnProperty.call(priorities, raw.priority) ? raw.priority : "",
      assignee: typeof raw.assignee === "string" ? raw.assignee : "",
      period: Object.prototype.hasOwnProperty.call(periods, raw.period) ? raw.period : "all",
      start: validDay(raw.start), end: validDay(raw.end), mine: area === "admin" && raw.mine === true,
    };
  } catch { return defaults; }
}

function validDay(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

function instant(value: string) {
  return Date.parse(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + "Z");
}

function day(value: Date) {
  return Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()) / 86400000;
}

export function assigneeKey(t: Ticket) {
  return t.assignee_id ?? (t.assignee ? "name:" + t.assignee : "unassigned");
}

function lastEvent(t: Ticket, actions: string[]) {
  return t.events?.slice().reverse().find(e => actions.includes(e.action))?.at;
}

function replyTime(t: Ticket) {
  return lastEvent(t, ["reply", "note", "complete", "reject"]);
}

function waitingSince(t: Ticket) {
  return lastEvent(t, ["reopen"]) ?? t.created_at;
}

function active(t: Ticket) {
  return t.status === "open" || t.status === "working";
}

function activity(t: Ticket) {
  return t.last_comment_at && instant(t.last_comment_at) > instant(t.updated_at) ? t.last_comment_at : t.updated_at;
}

function rank(t: Ticket, order: Order): number {
  switch (order) {
    case "oldest": return instant(t.created_at);
    case "newest": return -instant(t.created_at);
    case "recent": return -instant(t.updated_at);
    case "activity": return -instant(activity(t));
    case "popular": return -(t.likes ?? 0);
    case "comments": return -(t.comments ?? 0);
    case "views": return -(t.views ?? 0);
    case "status": return Object.keys(labels).indexOf(t.status);
    case "reply": {
      const at = replyTime(t);
      return at ? -instant(at) : Infinity;
    }
    case "progress": return -(t.progress ?? -1);
    case "due": return t.due_date && active(t) ? Date.parse(t.due_date) : Infinity;
    case "waiting": return active(t) ? instant(waitingSince(t)) : Infinity;
    case "priority": return (active(t) ? 0 : 4) + Object.keys(priorities).indexOf(t.priority ?? "normal");
  }
}

export function boardRows(rows: Ticket[], filters: Filters, search: string, userId?: string, now = new Date()) {
  const f = filters;
  const query = search.toLowerCase().trim();
  const today = day(now);
  const days = { today: 1, week: 7, month: 30, quarter: 90, all: 0, range: 0 }[f.period];
  const start = days ? today - days + 1 : f.period === "range" && f.start ? Date.parse(f.start) / 86400000 : -Infinity;
  const end = days ? today : f.period === "range" && f.end ? Date.parse(f.end) / 86400000 : Infinity;
  const filtered = rows.filter(t => {
    const created = day(new Date(instant(t.created_at)));
    return created >= start && created <= end && (!f.mine || t.assignee_id === userId) &&
      (!f.category || f.category === t.category) && (!f.assignee || f.assignee === assigneeKey(t)) &&
      (!f.priority || f.priority === t.priority) &&
      [t.title, t.public_summary, t.agent_name, t.requester, t.assignee, t.id].join(" ").toLowerCase().includes(query);
  });
  const visible = filtered.filter(t => f.status === "all" || t.status === f.status)
    .map(t => ({ t, score: rank(t, f.order), created: instant(t.created_at) }))
    .sort((a, b) => a.score - b.score || b.created - a.created || a.t.id.localeCompare(b.t.id))
    .map(item => item.t);
  return { filtered, visible };
}

export function orderHint(t: Ticket, order: Order) {
  switch (order) {
    case "oldest": case "newest": return "등록 " + date(t.created_at);
    case "activity": return "활동 " + date(activity(t));
    case "popular": return "공감 " + (t.likes ?? 0);
    case "comments": return "댓글 " + (t.comments ?? 0);
    case "views": return "조회 " + (t.views ?? 0);
    case "progress": return t.progress == null ? "진행률 미정" : "진행률 " + t.progress + "%";
    case "due": return !active(t) ? "처리 종료" : t.due_date ? "예정 " + t.due_date : "예정일 미정";
    case "priority": return "우선순위 " + priorities[t.priority ?? "normal"];
    case "waiting": return active(t) ? "미처리 " + Math.max(0, day(new Date()) - day(new Date(instant(waitingSince(t))))) + "일" : "처리 종료";
    case "reply": {
      const at = replyTime(t);
      return at ? "답변 " + date(at) : "답변 없음";
    }
    default: return "변경 " + date(t.updated_at);
  }
}
