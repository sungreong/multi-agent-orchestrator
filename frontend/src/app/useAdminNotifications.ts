import { apiFetch } from "../api/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { listAdminSignupRequests, listPublishRequests } from "../api/endpoints";
import { useToastStore } from "../stores/toastStore";
import type { User } from "../types/domain";
import { useIssues } from "../pages/incidents";
import { useBoardNotices, labels } from "../pages/requestBoard";
import { canOperate, type Page } from "./workspaceNavigation";

export function useAdminNotifications(user: User, open: (page: Page) => void) {
  const showToast = useToastStore(state => state.show);
  const { data: issues = [] } = useIssues();
  const unread = issues.filter(i => i.unread);
  const issueNotices = useRef(new Set<string>());
  useEffect(() => {
    const fresh = unread.filter(i => !issueNotices.current.has(i.id + ":" + i.notice_revision));
    if (!fresh.length) return;
    fresh.forEach(i => issueNotices.current.add(i.id + ":" + i.notice_revision));
    showToast({
      kind: "info", title: "운영 이슈 새 소식 " + fresh.length + "건",
      message: fresh[0].priority + " · " + fresh[0].agent_name + " v" + fresh[0].version_number,
      action: { label: "이슈 확인", onClick: () => open(canOperate(user.role) ? "incidents" : "issues") },
    });
  }, [unread, user.role, open, showToast]);
  const { data: notices } = useBoardNotices();
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const latest = notices?.find(n => !announced.current.has(n.id + ":" + n.revision));
    if (!latest) return;
    notices?.forEach(n => announced.current.add(n.id + ":" + n.revision));
    showToast({
      kind: "info", title: latest.scope === "received" ? "제작한 에이전트에 문의가 있습니다" :
        latest.scope === "mine" ? "내 문의 처리 상태가 변경됐습니다" : "관심 요청 상태가 변경됐습니다",
      message: labels[latest.status] + " · " + latest.title,
      action: { label: "게시판 열기", onClick: () => open("requests") },
    });
  }, [notices, open, showToast]);
  const previousPendingReviewCountRef = useRef<number | null>(null);
  const { data: publishRequests = [], isFetched: isPublishRequestsFetched } = useQuery({
    queryKey: ["publish-requests"],
    queryFn: listPublishRequests,
    enabled: canOperate(user.role),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const { data: signupRequests = [] } = useQuery({
    queryKey: ["admin-signup-requests", "pending"],
    queryFn: () => listAdminSignupRequests("pending"),
    enabled: user.role === "admin",
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const { data: tickets = 0, isSuccess: ticketsReady } = useQuery({
    queryKey: ["development-requests", "count", user.id],
    queryFn: () => apiFetch<number>("/api/admin/development-requests/count"),
    enabled: canOperate(user.role),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const previousTickets = useRef<number | null>(null);
  useEffect(() => {
    if (!canOperate(user.role) || !ticketsReady) return;
    const previous = previousTickets.current;
    previousTickets.current = tickets;
    if (previous === null || previous >= tickets) return;
    showToast({ kind: "info", title: "새 개발 요청 또는 Hub 문의가 있습니다",
      message: "접수 대기 " + tickets + "건", action: { label: "요청 관리", onClick: () => open("tickets") } });
  }, [tickets, ticketsReady, user.role, open, showToast]);
  const pendingPublishReviewCount = publishRequests.filter((request) => request.status === "pending").length;
  const pendingSignupRequestCount = signupRequests.filter((request) => request.status === "pending").length;

  useEffect(() => {
    if (!canOperate(user.role) || !isPublishRequestsFetched) return;

    const previousCount = previousPendingReviewCountRef.current;
    previousPendingReviewCountRef.current = pendingPublishReviewCount;

    if (previousCount === null || pendingPublishReviewCount <= previousCount) return;

    showToast({
      kind: "info",
      title: "새 배포 요청이 도착했습니다",
      message: `검토 대기 ${pendingPublishReviewCount}건`,
      action: {
        label: "배포 검토 열기",
        onClick: () => open("publish"),
      },
    });
  }, [isPublishRequestsFetched, pendingPublishReviewCount, showToast, user.role, open]);

  return { issues: unread.filter(i => i.reported || i.received).length,
    incidents: canOperate(user.role) ? unread.length : 0, requests: notices?.length ?? 0, tickets, publish: pendingPublishReviewCount, users: pendingSignupRequestCount };
}
