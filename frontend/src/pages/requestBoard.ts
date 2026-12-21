import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { useAuthStore } from "../stores/authStore";

export const categories = { feature: "기능 개선", bug: "오류 수정", tool: "도구 추가", question: "에이전트 문의", other: "기타" };
export const priorities = { urgent: "긴급", high: "높음", normal: "보통", low: "낮음" };
export const labels = { open: "접수", working: "작업 중", done: "완료", rejected: "반려" };
export const actions = { priority: "우선순위 변경", start: "작업 시작", assign: "담당자 지정", note: "메모 등록", complete: "완료", reject: "반려",
  reopen: "재접수", plan: "일정 저장", link: "배포 연결", reply: "제작자 답변" };
export const scopes = { public: "전체 공개", mine: "내 요청", watch: "관심 요청", received: "받은 문의" };
export type Scope = keyof typeof scopes;
export type Status = keyof typeof labels;
export type Action = keyof typeof actions;
export type Ticket = {
  id: string; title: string; body?: string; requester: string; agent_name?: string; version_number?: number;
  status: Status; revision: number; assignee: string | null; assignee_id?: string | null;
  created_at: string; updated_at: string; recipient_id?: string | null;
  public_summary: string | null; progress: number | null; due_date: string | null; release: string | null;
  category: keyof typeof categories; priority?: keyof typeof priorities;
  viewed?: boolean; views?: number; last_comment_at?: string | null;
  liked?: boolean; watching?: boolean; likes?: number; comments?: number; own?: boolean;
  events?: { actor: string; action: Action; note: string; at: string; assignee: string | null }[];
};
export type Notice = { id: string; title: string; revision: number; status: Status; scope: Scope };

export function useBoardNotices() {
  const id = useAuthStore(s => s.user?.id);
  return useQuery({ queryKey: ["development-requests", "notifications", id], enabled: !!id,
    queryFn: () => apiFetch<Notice[]>("/api/request-board/notifications"),
    refetchInterval: 30000, refetchOnWindowFocus: true, staleTime: 5000 });
}

export function boardPath(scope: Scope, admin: boolean) {
  if (admin) return "/api/admin/development-requests";
  if (scope === "mine") return "/api/development-requests";
  if (scope === "received") return "/api/request-board/received";
  return "/api/request-board";
}

export function initialScope(search: string): Scope {
  const value = new URLSearchParams(search).get("scope");
  return value === "mine" || value === "watch" || value === "received" ? value : "public";
}

export function date(value: string) {
  return new Date(/(Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + "Z")
    .toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" });
}

export function similarRequests(title: string, rows: Pick<Ticket, "id" | "title" | "public_summary">[]) {
  const words = [...new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 2))];
  if (!words.length) return [];
  return rows.map(row => {
    const content = (row.title + " " + row.public_summary).toLowerCase();
    return { ...row, score: words.filter(word => content.includes(word)).length };
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
}
