import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, useEffect, useRef, useState, type RefObject } from "react";
import { deleteChatSessions, listChatSessions } from "../api/endpoints";
import { ChatHistory } from "../components/ChatHistory";
import { useAuthStore } from "../stores/authStore";
import { useToastStore } from "../stores/toastStore";
import type { User } from "../types/domain";
import type { OperationsPage } from "./workspaceNavigation";

const IncidentsPage = lazy(() => import("../pages/IncidentsPage"));
const NoticesPage = lazy(() => import("../pages/ServiceNoticesPage"));
const AgentHubPage = lazy(() => import("../pages/AgentHubPage").then((module) => ({ default: module.AgentHubPage })));
const ChatPage = lazy(() => import("../pages/ChatPage").then((module) => ({ default: module.ChatPage })));

export function useOperations(user: User, tab: OperationsPage, active: boolean, showHistory: boolean,
  historyDialog: RefObject<HTMLDialogElement | null>, setTab: (tab: OperationsPage) => void, openStudio: () => void) {
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);
  const [chatVisited, setChatVisited] = useState(false);
  useEffect(() => { if (active && tab === "chat") setChatVisited(true); }, [active, tab]);
  const chatActivity = useRef({ hasDraft: false, running: false });
  function canLeaveChat() {
    const { hasDraft, running } = chatActivity.current;
    if (running) {
      return window.confirm("대화를 전환하면 응답 수신이 중단되고 작성 중인 내용이 사라집니다. 전환할까요?");
    }
    return !hasDraft || window.confirm("작성 중인 메시지를 버리고 대화를 전환할까요?");
  }
  const [chatKey, setChatKey] = useState(0);
  const [activeChatSessionId, setActiveChatSessionId] = useState<string | null>(null);
  const [restoreChatSessionId, setRestoreChatSessionId] = useState<string | null>(null);
  useEffect(() => {
    if (tab !== "chat") setRestoreChatSessionId(null);
  }, [tab]);
  const history = useQuery({
    queryKey: ["chat-sessions"],
    queryFn: listChatSessions,
    enabled: showHistory,
  });
  const deleteSessionsMutation = useMutation({
    mutationFn: deleteChatSessions,
    onSuccess: async (data) => {
      if (useAuthStore.getState().user?.id !== user.id) return;
      const deleted = new Set(data.deleted_session_ids);
      if (activeChatSessionId && deleted.has(activeChatSessionId)) {
        setActiveChatSessionId(null);
        setRestoreChatSessionId(null);
        setChatKey((value) => value + 1);
      }
      queryClient.removeQueries({
        predicate: ({ queryKey: [kind, id] }) =>
          (kind === "chat-session-messages" || kind === "chat-session-agents") &&
          typeof id === "string" && deleted.has(id),
      });
      await queryClient.invalidateQueries({ queryKey: ["chat-sessions"] });
      showToast({
        kind: "success",
        title: data.deleted_count ? "대화 이력을 삭제했습니다" : "삭제할 대화가 없습니다",
        message: data.deleted_count ? `${data.deleted_count}개 대화가 정리되었습니다.` : "이미 삭제되었거나 권한이 없는 대화입니다.",
      });
    },
    onError: (error) => {
      if (useAuthStore.getState().user?.id !== user.id) return;
      showToast({
        kind: "error",
        title: "대화 이력을 삭제하지 못했습니다",
        message: error instanceof Error ? error.message : "잠시 후 다시 시도하세요.",
      });
    },
  });
  function openNewChat() {
    if (!canLeaveChat()) return;
    historyDialog.current?.close();
    setActiveChatSessionId(null);
    setRestoreChatSessionId(null);
    setTab("chat");
    setChatKey((value) => value + 1);
  }

  function openChatSession(sessionId: string) {
    if (sessionId === activeChatSessionId) {
      historyDialog.current?.close();
      setTab("chat");
      return;
    }
    if (!canLeaveChat()) return;
    historyDialog.current?.close();
    setChatKey((value) => value + 1);
    setActiveChatSessionId(sessionId);
    setRestoreChatSessionId(sessionId);
    setTab("chat");
  }

  const historyPanel = (
    <ChatHistory
      sessions={history.data}
      loading={history.isFetching}
      failed={history.isError}
      onRetry={() => void history.refetch()}
      activeId={activeChatSessionId}
      onOpen={openChatSession}
      deleting={deleteSessionsMutation.isPending}
      onDelete={(payload, onSuccess) => deleteSessionsMutation.mutate(payload, { onSuccess })}
    />
  );

  const content = (
    <>
      {active && tab === "issues" && <IncidentsPage/>}
      {active && tab === "notices" && <NoticesPage/>}
      {tab === "hub" && <AgentHubPage onOpenChat={() => setTab("chat")} />}
      <div className={tab === "chat" ? "min-h-0 flex-1 overflow-hidden" : "hidden"}>
        {(chatVisited || tab === "chat") && <ChatPage key={chatKey} visible={active && tab === "chat"} activityRef={chatActivity} activeSessionId={activeChatSessionId}
          restoreAgents={Boolean(restoreChatSessionId)} onSessionChange={setActiveChatSessionId}
          onOpenHub={() => setTab("hub")} onOpenStudio={openStudio} />}
      </div>
    </>
  );
  return { openNewChat, historyPanel, content };
}
