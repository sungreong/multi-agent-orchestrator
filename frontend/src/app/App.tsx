import {
  Bot,
  Building2,
  Clock3,
  LogOut,
  MessageSquarePlus,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { deleteChatSessions, listAdminSignupRequests, listChatSessions, listPublishRequests } from "../api/endpoints";
import { MockLoginPage } from "../pages/MockLoginPage";
import { useAuthStore } from "../stores/authStore";
import { useToastStore } from "../stores/toastStore";
import { ToastViewport } from "../components/ToastViewport";

type Tab = "hub" | "studio" | "chat" | "admin";
type StudioFocusTab = "settings" | "documents" | "tools" | "test";

const AgentBuilderPage = lazy(() => import("../pages/AgentBuilderPage").then((module) => ({ default: module.AgentBuilderPage })));
const AgentHubPage = lazy(() => import("../pages/AgentHubPage").then((module) => ({ default: module.AgentHubPage })));
const AdminPublishRequestsPage = lazy(() => import("../pages/AdminPublishRequestsPage").then((module) => ({ default: module.AdminPublishRequestsPage })));
const ChatPage = lazy(() => import("../pages/ChatPage").then((module) => ({ default: module.ChatPage })));

export function App() {
  const { user, logout } = useAuthStore();
  const queryClient = useQueryClient();
  const showToast = useToastStore((state) => state.show);
  const [tab, setTab] = useState<Tab>("chat");
  const [chatKey, setChatKey] = useState(0);
  const [activeChatSessionId, setActiveChatSessionId] = useState<string | null>(null);
  const [restoreChatSessionId, setRestoreChatSessionId] = useState<string | null>(null);
  const [historyRestoreToken, setHistoryRestoreToken] = useState(0);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historySelectionMode, setHistorySelectionMode] = useState(false);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<string[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [studioDraftFocus, setStudioDraftFocus] = useState<{ agentId: string; token: number; detailTab?: StudioFocusTab } | null>(null);
  const previousPendingReviewCountRef = useRef<number | null>(null);
  const { data: chatSessions = [], isFetching: isFetchingChatSessions, refetch: refetchChatSessions } = useQuery({
    queryKey: ["chat-sessions"],
    queryFn: listChatSessions,
    enabled: Boolean(user),
  });
  const { data: publishRequests = [], isFetched: isPublishRequestsFetched } = useQuery({
    queryKey: ["publish-requests"],
    queryFn: listPublishRequests,
    enabled: user?.role === "admin",
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const { data: signupRequests = [] } = useQuery({
    queryKey: ["admin-signup-requests"],
    queryFn: () => listAdminSignupRequests("pending"),
    enabled: user?.role === "admin",
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const deleteSessionsMutation = useMutation({
    mutationFn: deleteChatSessions,
    onSuccess: async (data) => {
      const deletedIds = data.deleted_session_ids;
      if (activeChatSessionId && deletedIds.includes(activeChatSessionId)) {
        setActiveChatSessionId(null);
        setRestoreChatSessionId(null);
        setChatKey((value) => value + 1);
      }
      setSelectedHistoryIds([]);
      setHistorySelectionMode(false);
      await queryClient.invalidateQueries({ queryKey: ["chat-sessions"] });
      await Promise.all(
        deletedIds.flatMap((sessionId) => [
          queryClient.invalidateQueries({ queryKey: ["chat-session-messages", sessionId] }),
          queryClient.invalidateQueries({ queryKey: ["chat-session-agents", sessionId] }),
        ]),
      );
      showToast({
        kind: "success",
        title: data.deleted_count ? "대화 이력을 삭제했습니다" : "삭제할 대화가 없습니다",
        message: data.deleted_count ? `${data.deleted_count}개 대화가 정리되었습니다.` : "이미 삭제되었거나 권한이 없는 대화입니다.",
      });
    },
    onError: (error) => {
      showToast({
        kind: "error",
        title: "대화 이력을 삭제하지 못했습니다",
        message: error instanceof Error ? error.message : "잠시 후 다시 시도하세요.",
      });
    },
  });
  const pendingPublishReviewCount = publishRequests.filter((request) => request.status === "pending").length;
  const pendingSignupRequestCount = signupRequests.filter((request) => request.status === "pending").length;
  const pendingAdminActionCount = pendingPublishReviewCount + pendingSignupRequestCount;

  function logoutAndReset() {
    logout();
    queryClient.clear();
  }

  useEffect(() => {
    if (!user) {
      queryClient.clear();
    }
  }, [queryClient, user]);

  useEffect(() => {
    if (user?.role !== "admin") {
      previousPendingReviewCountRef.current = null;
    }
  }, [user?.role]);

  useEffect(() => {
    if (user?.role !== "admin" || !isPublishRequestsFetched) return;

    const previousCount = previousPendingReviewCountRef.current;
    previousPendingReviewCountRef.current = pendingPublishReviewCount;

    if (previousCount === null || pendingPublishReviewCount <= previousCount) return;

    showToast({
      kind: "info",
      title: "새 배포 요청이 도착했습니다",
      message: `검토 대기 ${pendingPublishReviewCount}건`,
      action: {
        label: "Admin 열기",
        onClick: () => setTab("admin"),
      },
    });
  }, [isPublishRequestsFetched, pendingPublishReviewCount, showToast, user?.role]);

  useEffect(() => {
    const availableIds = new Set(chatSessions.map((session) => session.id));
    if (selectedHistoryIds.some((id) => !availableIds.has(id))) {
      setSelectedHistoryIds((ids) => ids.filter((id) => availableIds.has(id)));
    }
    if (!chatSessions.length && historySelectionMode) {
      setHistorySelectionMode(false);
    }
  }, [chatSessions, historySelectionMode, selectedHistoryIds]);

  if (!user) {
    return <MockLoginPage />;
  }

  const tabs = [
    { id: "hub" as const, label: "Hub", icon: Building2 },
    { id: "studio" as const, label: "Studio", icon: Bot },
    { id: "chat" as const, label: "Chat", icon: MessagesSquare },
    ...(user.role === "admin"
      ? [{ id: "admin" as const, label: "Admin", icon: ShieldCheck, badgeCount: pendingAdminActionCount }]
      : []),
  ];

  function openNewChat() {
    setActiveChatSessionId(null);
    setRestoreChatSessionId(null);
    setTab("chat");
    setChatKey((value) => value + 1);
  }

  function openStudioDraft(agentId: string, detailTab: StudioFocusTab = "settings") {
    setStudioDraftFocus((current) => ({ agentId, detailTab, token: (current?.token ?? 0) + 1 }));
    setTab("studio");
  }

  function openChatSession(sessionId: string) {
    setActiveChatSessionId(sessionId);
    setRestoreChatSessionId(sessionId);
    setHistoryRestoreToken((value) => value + 1);
    setTab("chat");
  }

  function removeChatSession(sessionId: string) {
    if (!window.confirm("이 대화 이력을 삭제할까요?")) return;
    deleteSessionsMutation.mutate({ session_ids: [sessionId] });
  }

  function toggleHistorySelection(sessionId: string) {
    setSelectedHistoryIds((ids) =>
      ids.includes(sessionId) ? ids.filter((id) => id !== sessionId) : [...ids, sessionId],
    );
  }

  function toggleVisibleHistorySelection() {
    const visibleIds = filteredChatSessions.map((session) => session.id);
    if (!visibleIds.length) return;
    const allVisibleSelected = visibleIds.every((id) => selectedHistoryIds.includes(id));
    setSelectedHistoryIds((ids) => {
      if (allVisibleSelected) {
        return ids.filter((id) => !visibleIds.includes(id));
      }
      return Array.from(new Set([...ids, ...visibleIds]));
    });
  }

  function removeSelectedChatSessions() {
    if (!selectedHistoryIds.length) return;
    if (!window.confirm(`선택한 대화 ${selectedHistoryIds.length}개를 삭제할까요?`)) return;
    deleteSessionsMutation.mutate({ session_ids: selectedHistoryIds });
  }

  function removeAllChatSessions() {
    if (!chatSessions.length) return;
    if (!window.confirm(`전체 대화 이력 ${chatSessions.length}개를 모두 삭제할까요?`)) return;
    deleteSessionsMutation.mutate({ delete_all: true });
  }

  const isChat = tab === "chat";
  const isAdmin = tab === "admin";
  const normalizedHistoryQuery = historyQuery.trim().toLowerCase();
  const filteredChatSessions = normalizedHistoryQuery
    ? chatSessions.filter((session) =>
        [session.title, ...(session.selected_agents ?? []).map((agent) => agent.name)].some((value) =>
          value.toLowerCase().includes(normalizedHistoryQuery),
        ),
      )
    : chatSessions;
  const selectedHistorySet = new Set(selectedHistoryIds);
  const visibleHistoryIds = filteredChatSessions.map((session) => session.id);
  const allVisibleHistorySelected =
    visibleHistoryIds.length > 0 && visibleHistoryIds.every((id) => selectedHistorySet.has(id));
  const deletingHistory = deleteSessionsMutation.isPending;

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-[#f7f7f5]">
      <aside
        className={`hidden h-full min-h-0 shrink-0 overflow-hidden border-r border-slate-200 bg-[#f2f2ef] md:flex md:flex-col ${
          sidebarCollapsed ? "w-16 p-2" : "w-72 p-3 2xl:w-80"
        }`}
      >
        <div className={`mb-3 flex shrink-0 gap-2 ${sidebarCollapsed ? "flex-col" : "items-center"}`}>
          <button
            className={`flex h-10 items-center border border-slate-300 bg-white text-sm font-medium hover:bg-slate-50 ${
              sidebarCollapsed ? "w-10 justify-center px-0" : "flex-1 gap-2 px-3"
            }`}
            style={{ borderRadius: 8 }}
            onClick={openNewChat}
            title="새 대화"
          >
            <MessageSquarePlus size={17} />
            {sidebarCollapsed ? null : "새 대화"}
          </button>
          <button
            className="button h-10 w-10 shrink-0 px-0"
            aria-label={sidebarCollapsed ? "사이드바 펼치기" : "사이드바 접기"}
            title={sidebarCollapsed ? "사이드바 펼치기" : "사이드바 접기"}
            onClick={() => setSidebarCollapsed((value) => !value)}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
        <nav className="grid shrink-0 gap-1">
          {tabs.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                aria-label={
                  item.badgeCount
                    ? `${item.label}, 처리 대기 ${item.badgeCount}건`
                    : item.label
                }
                className={`flex h-10 items-center text-sm text-slate-700 hover:bg-white ${
                  tab === item.id ? "bg-white font-semibold shadow-sm" : ""
                } ${sidebarCollapsed ? "relative justify-center px-0" : "gap-3 px-3"}`}
                style={{ borderRadius: 8 }}
                title={sidebarCollapsed ? item.label : undefined}
                onClick={() => setTab(item.id)}
              >
                <Icon className="shrink-0" size={17} />
                {sidebarCollapsed ? null : <span className="min-w-0 flex-1 text-left">{item.label}</span>}
                {item.badgeCount ? <NavCountBadge count={item.badgeCount} compact={sidebarCollapsed} /> : null}
              </button>
            );
          })}
        </nav>
        {!sidebarCollapsed ? (
        <div className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden border-t border-slate-300 pt-3">
          <div className="mb-2 grid shrink-0 gap-2 px-1">
            <div className="flex items-center justify-between">
              <span className="label">채팅 이력</span>
              <span className="text-xs text-slate-500">{isFetchingChatSessions ? "동기화" : chatSessions.length}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {historySelectionMode ? (
                <>
                  <button className="button h-7 px-2 text-xs" disabled={!visibleHistoryIds.length || deletingHistory} onClick={toggleVisibleHistorySelection}>
                    {allVisibleHistorySelected ? "화면 해제" : "화면 선택"}
                  </button>
                  <button className="button h-7 px-2 text-xs" disabled={!selectedHistoryIds.length || deletingHistory} onClick={removeSelectedChatSessions}>
                    선택 삭제 {selectedHistoryIds.length ? selectedHistoryIds.length : ""}
                  </button>
                  <button
                    className="button h-7 px-2 text-xs"
                    disabled={deletingHistory}
                    onClick={() => {
                      setHistorySelectionMode(false);
                      setSelectedHistoryIds([]);
                    }}
                  >
                    취소
                  </button>
                </>
              ) : (
                <>
                  <button className="button h-7 px-2 text-xs" disabled={!chatSessions.length || deletingHistory} onClick={() => setHistorySelectionMode(true)}>
                    선택
                  </button>
                  <button className="button h-7 px-2 text-xs" disabled={!chatSessions.length || deletingHistory} onClick={removeAllChatSessions}>
                    전체 삭제
                  </button>
                </>
              )}
            </div>
          </div>
          <label className="search-field mb-2 block shrink-0">
            <Search className="search-field-icon" size={14} />
            <input
              className="input search-field-input-sm h-9 text-xs"
              placeholder="대화, 에이전트 검색"
              value={historyQuery}
              onChange={(event) => setHistoryQuery(event.target.value)}
            />
          </label>
          <div className="grid min-h-0 flex-1 auto-rows-max content-start gap-1 overflow-y-auto pr-1">
            {filteredChatSessions.map((session) => {
              const selectedForDelete = selectedHistorySet.has(session.id);
              return (
                <div
                  key={session.id}
                  className={`group grid items-stretch border transition-colors hover:bg-white ${
                    historySelectionMode ? "grid-cols-[2rem_minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)_2rem]"
                  } ${
                    activeChatSessionId === session.id
                      ? "border-slate-900 bg-white font-semibold"
                      : selectedForDelete
                        ? "border-slate-400 bg-white"
                        : "border-transparent"
                  }`}
                  style={{ borderRadius: 8 }}
                >
                  {historySelectionMode ? (
                    <button
                      className="flex items-center justify-center"
                      aria-label={`${session.title} 선택`}
                      disabled={deletingHistory}
                      onClick={() => toggleHistorySelection(session.id)}
                    >
                      <span
                        className={`flex h-4 w-4 items-center justify-center border text-[10px] ${
                          selectedForDelete ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white"
                        }`}
                        style={{ borderRadius: 4 }}
                      >
                        {selectedForDelete ? "✓" : ""}
                      </span>
                    </button>
                  ) : null}
                  <button
                    className="min-w-0 px-3 py-2 text-left text-sm"
                    onClick={() => (historySelectionMode ? toggleHistorySelection(session.id) : openChatSession(session.id))}
                  >
                    <span className="block truncate">{session.title}</span>
                    <span className="mt-1 flex items-center gap-1 text-xs font-normal text-slate-500">
                      <Clock3 size={12} className="shrink-0" />
                      <span className="truncate">{formatChatDate(session.updated_at)}</span>
                    </span>
                    {session.selected_agents?.length ? (
                      <span className="mt-1 block truncate text-xs font-normal text-slate-500">
                        {session.selected_agents.map((agent) => agent.name).join(", ")}
                      </span>
                    ) : null}
                  </button>
                  {!historySelectionMode ? (
                    <button
                      className="flex items-center justify-center text-slate-400 opacity-0 transition-opacity hover:text-rose-600 group-hover:opacity-100 focus:opacity-100"
                      title="대화 이력 삭제"
                      aria-label="대화 이력 삭제"
                      disabled={deletingHistory}
                      onClick={() => removeChatSession(session.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  ) : null}
                </div>
              );
            })}
            {!chatSessions.length ? (
              <div className="border border-dashed border-slate-300 bg-white/60 px-3 py-3 text-xs leading-5 text-slate-500" style={{ borderRadius: 8 }}>
                첫 메시지를 보내면 이곳에 사용자별 대화가 쌓입니다.
              </div>
            ) : null}
            {chatSessions.length && !filteredChatSessions.length ? (
              <div className="px-2 py-3 text-xs text-slate-500">검색 결과가 없습니다.</div>
            ) : null}
          </div>
        </div>
        ) : null}
        <div className={`mt-auto shrink-0 border-t border-slate-300 ${sidebarCollapsed ? "pt-2" : "pt-3"}`}>
          {sidebarCollapsed ? null : (
            <>
              <div className="mb-2 truncate text-sm font-medium">{user.display_name}</div>
              <div className="mb-3 truncate text-xs text-slate-500">{user.email}</div>
            </>
          )}
          <button
            className={`button ${sidebarCollapsed ? "h-10 w-10 px-0" : "w-full justify-start"}`}
            onClick={logoutAndReset}
            title="로그아웃"
          >
            <LogOut size={16} />
            {sidebarCollapsed ? null : "로그아웃"}
          </button>
        </div>
      </aside>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 md:hidden">
          <span className="flex min-w-0 items-center gap-2">
            <img className="h-7 w-7 shrink-0" src="/brand-mark.svg" alt="" aria-hidden="true" />
            <strong className="truncate">Multi Agent Platform</strong>
          </span>
          <button className="button" onClick={logoutAndReset} title="로그아웃">
            <LogOut size={16} />
          </button>
        </header>
        <div
          className={
            isChat
              ? "flex min-h-0 flex-1 flex-col"
              : isAdmin
                ? "min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5 lg:px-6 2xl:px-8"
              : "min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5 lg:px-6 2xl:px-8"
          }
        >
          <div className="mb-4 flex shrink-0 gap-2 md:hidden">
            {tabs.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  aria-label={
                    item.badgeCount
                      ? `${item.label}, 처리 대기 ${item.badgeCount}건`
                      : item.label
                  }
                  className={`button ${tab === item.id ? "button-primary" : ""}`}
                  onClick={() => setTab(item.id)}
                >
                  <Icon size={16} />
                  {item.label}
                  {item.badgeCount ? <NavCountBadge count={item.badgeCount} /> : null}
                </button>
              );
            })}
          </div>
        <Suspense fallback={<PageLoadingState />}>
          {tab === "hub" ? <AgentHubPage onOpenChat={() => setTab("chat")} /> : null}
          {tab === "studio" ? (
            <AgentBuilderPage
              focusDraftAgentId={studioDraftFocus?.agentId ?? null}
              focusDraftToken={studioDraftFocus?.token ?? 0}
              focusDraftDetailTab={studioDraftFocus?.detailTab}
            />
          ) : null}
          {tab === "chat" ? (
            <div className="min-h-0 flex-1 overflow-hidden">
              <ChatPage
                key={chatKey}
                activeSessionId={activeChatSessionId}
                restoreSessionId={restoreChatSessionId}
                restoreToken={historyRestoreToken}
              onSessionChange={setActiveChatSessionId}
              onHistoryChanged={() => void refetchChatSessions()}
              onOpenHub={() => setTab("hub")}
              onOpenStudio={() => setTab("studio")}
            />
            </div>
          ) : null}
          {tab === "admin" && user.role === "admin" ? <AdminPublishRequestsPage onOpenStudioDraft={openStudioDraft} /> : null}
        </Suspense>
        </div>
      </main>
      <ToastViewport />
    </div>
  );
}

function formatChatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function PageLoadingState() {
  return (
    <div className="grid h-full min-h-64 place-items-center text-sm text-slate-500">
      화면을 불러오는 중입니다.
    </div>
  );
}

function NavCountBadge({ count, compact = false }: { count: number; compact?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center bg-amber-400 text-[11px] font-semibold leading-none text-slate-950 ${
        compact ? "absolute right-0.5 top-0.5 h-4 min-w-4 px-1" : "h-5 min-w-5 px-1.5"
      }`}
      style={{ borderRadius: 999 }}
    >
      {formatNavCount(count)}
    </span>
  );
}

function formatNavCount(count: number) {
  return count > 99 ? "99+" : String(count);
}
