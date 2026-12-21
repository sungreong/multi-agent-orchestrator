import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { useAuthStore } from "../stores/authStore";

export const categories = { answer: "잘못된 답변", search: "문서 검색 오류", tool: "도구 실행 오류", slow: "응답 지연",
  outage: "서비스 장애", access: "권한 문제", other: "기타" };
export const priorities = { P1: "긴급", P2: "높음", P3: "보통", P4: "낮음" };
export const states = { open: "접수", working: "조치 중", verifying: "신고자 확인 대기", closed: "종료" };
export const actions = { start: "조치 시작", assign: "담당자 지정", priority: "우선순위 변경", note: "진행 상황 공유",
  internal: "관리자 내부 메모", team: "운영팀 메모", resolve: "해결 확인 요청", confirm: "해결 확인 및 종료", reopen: "재처리 요청" };
export type Action = keyof typeof actions;
export type Priority = keyof typeof priorities;
export type Issue = {
  id: string; title: string; category: keyof typeof categories; priority: Priority;
  status: keyof typeof states; agent_name: string; version_number: number; created_at: string;
  reported: boolean; received: boolean; assigned: boolean; assignee: string | null;
  unread: boolean; notice_revision: number;
};
export type Evidence = {
  run_id?: string; model?: string; duration_ms?: number; status?: string; tools?: string[]; errors?: string[];
  consent: boolean; question?: string; answer?: string; trace?: {step: string; status: string; latency_ms?: number}[];
};
export type Detail = Issue & {
  reporter: string; agent_id: string; version_id: string; occurred_at: string; description: string; impact: string;
  first_response_at?: string; revision: number; evidence: Evidence;
  events: { action: Action; at: string; actor: string; note: string; before?: string; after?: string; cause?: string;
    verification?: string; release?: {id: string; number: number}; assignee?: string }[];
};

export function useIssues() {
  const user = useAuthStore(s => s.user);
  return useQuery({ queryKey: ["incidents", user?.id, user?.role], enabled: !!user,
    queryFn: () => apiFetch<Issue[]>("/api/incidents"), refetchInterval: 30000,
    refetchOnWindowFocus: true, staleTime: 0 });
}

export function firstResponse(issue: Detail) {
  if (!issue.first_response_at) return "응답 대기";
  const seconds = Math.max(0, Math.round((Date.parse(issue.first_response_at) - Date.parse(issue.created_at)) / 1000));
  if (seconds < 60) return seconds + "초";
  return (seconds >= 3600 ? Math.floor(seconds / 3600) + "시간 " : "") + Math.floor(seconds % 3600 / 60) + "분";
}
