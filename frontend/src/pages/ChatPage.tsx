import { ChatReleaseNotice, useReleaseWatch } from "../components/ChatReleaseNotice";
import { runChatSession } from "../api/workspaceRuns";
import { DocumentProgress } from "../components/DocumentProgress";
import {
  Bot,
  BotMessageSquare,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  PanelRight,
  Square,
  ArrowUp,
  X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyboardEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sameTeam } from "../components/TeamAssignments";
import { ChatRunControls, defaults, type RunSettings } from "../components/ChatRunControls";
import { usageLabel } from "../components/RunAnswers";
import { apiFetch } from "../api/client";
import {
  createChatSession,
  getRuntimeSettings,
  getRunTrace,
  listChatMessages,
  listChatSessionAgents,
  listHubAgents,
} from "../api/endpoints";
import { ChatSidePanel } from "../components/ChatSidePanel";
import { ChatMessageRow } from "../components/ChatMessageRow";
import { ChatQuickStart } from "../components/ChatQuickStart";
import { DocumentReferencesPanel } from "../components/DocumentReferencesPanel";
import { RunTraceModal } from "../components/RunTraceModal";
import { RunTracePanel } from "../components/RunTracePanel";
import { useAuthStore } from "../stores/authStore";
import { useSelectedAgentsStore } from "../stores/selectedAgentsStore";
import { useToastStore } from "../stores/toastStore";
import type {
  AgentCard,
  RagReference,
} from "../types/domain";
import { ChatAgentPicker } from "../components/ChatAgentPicker";
import { useChatShortcuts } from "../hooks/useChatShortcuts";
import { agentSelectionLabel, toHubAgentCard } from "./agentCardUtils";
import {
  appendVisibleStreamEvent,
  formatStreamEvent,
  toStreamEvent,
  type StreamEvent,
} from "./chatStreamEvents";
import { groupMessagesByLocalDate } from "./chatDateGroups";

type Message = {
  id?: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at?: string;
  failed?: boolean;
  run_id?: string | null;
  rag_references?: RagReference[];
};

const EMPTY_AGENTS: AgentCard[] = [];
const StableMessageRow = memo(ChatMessageRow);

type Props = {
  visible?: boolean;
  activityRef?: { current: { hasDraft: boolean; running: boolean } };
  activeSessionId?: string | null;
  restoreAgents?: boolean;
  onSessionChange?: (sessionId: string | null) => void;
  onOpenHub?: () => void;
  onOpenStudio?: () => void;
};

export function ChatPage({
  visible = true,
  activityRef,
  activeSessionId = null,
  restoreAgents = false,
  onSessionChange,
  onOpenHub,
  onOpenStudio,
}: Props) {
  const queryClient = useQueryClient();
  const selected = useSelectedAgentsStore((state) => state.selected);
  const remove = useSelectedAgentsStore((state) => state.remove);
  const setSelected = useSelectedAgentsStore((state) => state.setSelected);
  const maxSelectedAgents = useSelectedAgentsStore((state) => state.maxSelectedAgents);
  const setMaxSelectedAgents = useSelectedAgentsStore((state) => state.setMaxSelectedAgents);
  const showToast = useToastStore((state) => state.show);
  const userId = useAuthStore((state) => state.user?.id);
  const { data: runtimeSettings } = useQuery({ queryKey: ["runtime-settings"], queryFn: getRuntimeSettings, staleTime: 30_000 });
  const hub = useQuery({
    queryKey: ["hub-agents", userId], queryFn: listHubAgents, staleTime: 15_000,
    refetchInterval: selected.length ? 30_000 : false, refetchOnWindowFocus: "always",
  });
  const hubAgentData = hub.data ?? EMPTY_AGENTS;
  // History navigation remounts the page. A new session created during a run already has local messages.
  const [restoring, setRestoring] = useState(Boolean(activeSessionId));
  const history = useQuery({
    queryKey: ["chat-session-messages", activeSessionId],
    queryFn: () => listChatMessages(activeSessionId!),
    enabled: restoring,
    retry: 1,
  });
  const selection = useQuery({
    queryKey: ["chat-session-agents", activeSessionId],
    queryFn: () => listChatSessionAgents(activeSessionId!),
    enabled: restoring && restoreAgents,
    retry: 1,
  });
  const restoreFailed = restoring && (history.isError || (restoreAgents && selection.isError));
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(activeSessionId);
  const [traceId, setTraceId] = useState<string | null>(null);
  const [traceModalRunId, setTraceModalRunId] = useState<string | null>(null);
  const [streamEvents, setStreamEvents] = useState<StreamEvent[]>([]);
  const [agentDrafts, setAgentDrafts] = useState<Record<string, string>>({});
  const [referencePanel, setReferencePanel] = useState<{
    messageLabel: string;
    references: RagReference[];
  } | null>(null);
  const [liveStatus, setLiveStatus] = useState("대기 중");
  const [settings, setSettings] = useState<RunSettings>(defaults);
  const [usage, setUsage] = useState("");
  const [stopping, setStopping] = useState(false);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    if (activityRef) activityRef.current = { hasDraft: Boolean(input.trim()), running };
  }, [activityRef, input, running]);
  const [showTrace, setShowTrace] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const shortcuts = useChatShortcuts(userId);
  const [retryInput, setRetryInput] = useState("");
  const activeRunId = useRef<string | null>(null);
  const [participants, setParticipants] = useState<AgentCard[]>([]);
  const [expandedDateKeys, setExpandedDateKeys] = useState<Set<string>>(() => new Set());
  const composer = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const trace = useQuery({
    queryKey: ["run-trace", traceId],
    queryFn: () => getRunTrace(traceId!),
    enabled: showTrace && Boolean(traceId),
    retry: 1,
  });
  const openReferences = useCallback((references: RagReference[], index: number) => {
    setShowTrace(false);
    setReferencePanel({ messageLabel: `답변 ${index + 1}`, references });
  }, []);
  const seenSeqRef = useRef<Set<number>>(new Set());
  const availableAgents = useMemo(() => hubAgentData.map(toHubAgentCard), [hubAgentData]);
  const { changes, setChanges } = useReleaseWatch(availableAgents, hub.isSuccess && !hub.isFetching && !running && !restoring, visible);
  const isSingleAgent = selected.length === 1;
  const selectedVersionIds = selected.map((agent) => agent.version_id);
  const assignments = settings.agent_assignments;
  const hasAssignments = sameTeam(assignments, selected);
  const team = hasAssignments ? assignments!.map(row => selected.find(a => a.version_id === row.version_id)!) : selected;
  useEffect(() => {
    if (assignments && !hasAssignments) {
      setSettings(previous => ({ ...previous, agent_assignments: undefined }));
      showToast({ kind: "warning", title: "참여 에이전트가 바뀌어 직접 분담을 초기화했습니다." });
    }
  }, [assignments, hasAssignments, showToast]);
  const showSidePanel = showTrace || Boolean(referencePanel);
  const chatDateGroups = useMemo(() => groupMessagesByLocalDate(messages), [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (runtimeSettings?.max_selected_agents) {
      setMaxSelectedAgents(runtimeSettings.max_selected_agents);
    }
  }, [runtimeSettings?.max_selected_agents, setMaxSelectedAgents]);

  useEffect(() => {
    if (!restoring || !history.isSuccess || history.isFetching) return;
    if (restoreAgents && (!selection.isSuccess || selection.isFetching)) return;
    setMessages(history.data.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      created_at: message.created_at,
      run_id: message.run_id,
      rag_references: normalizeRagReferences(message.rag_references ?? message.metadata_json?.rag_references),
    })));
    if (restoreAgents && selection.data) {
      const released = selection.data.selected_agents.filter(a => a.source === "hub" && a.lifecycle_status === "published");
      setSelected(released);
      if (released.length !== selection.data.selected_agents.length) {
        showToast({ kind: "info", title: "이전 대화의 초안은 제외했습니다.", message: "초안은 Studio 팀 테스트에서 실행하세요." });
      }
      setChanges(selection.data.notices);
      void hub.refetch();
      for (const notice of selection.data.notices) {
        showToast({
          kind: notice.type === "removed" ? "warning" : "info",
          title: notice.type === "removed" ? "에이전트 제거됨" : "에이전트 업데이트됨",
          message: notice.message,
          durationMs: 7000,
        });
      }
      if (selection.data.notices.length) void queryClient.invalidateQueries({ queryKey: ["chat-sessions"] });
    }
    setRestoring(false);
  }, [history.data, history.isFetching, history.isSuccess, queryClient, restoreAgents, restoring,
    selection.data, selection.isFetching, selection.isSuccess, setSelected, showToast]);

  async function runChat() {
    if (restoring || !input.trim() || running) return;
    if (!selected.length) {
      setPickerOpen(true);
      return;
    }
    setChanges([]);
    setRetryInput("");
    setParticipants(selected);
    const userInput = input.trim();
    const submittedAt = new Date().toISOString();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    seenSeqRef.current = new Set();
    setInput("");
    setUsage("");
    setRunning(true);
    setTraceId(null);
    setShowTrace(false);
    setStreamEvents([]);
    setAgentDrafts({});
    setReferencePanel(null);
    setPickerOpen(false);
    setLiveStatus("연결 중");
    let assistant = "";
    activeRunId.current = null;
    let runId = "";
    let terminal = false;
    const updateAssistantMessage = (content: string, extras: Partial<Message> = {}) => {
      setMessages((items) => {
        const next = [...items];
        const previous = next[next.length - 1];
        next[next.length - 1] = {
          ...(previous ?? {}),
          role: "assistant",
          content,
          created_at: previous?.created_at ?? submittedAt,
          ...extras,
        };
        return next;
      });
    };
    setMessages((items) => [
      ...items,
      { role: "user", content: userInput, created_at: submittedAt },
      { role: "assistant", content: "", created_at: submittedAt },
    ]);
    let requestSessionId = sessionId;
    try {
      if (!requestSessionId) {
        const created = await createChatSession(sessionTitle(userInput), controller.signal);
        if (controller.signal.aborted) return;
        requestSessionId = created.id;
        setSessionId(created.id);
        onSessionChange?.(created.id);
        void queryClient.invalidateQueries({ queryKey: ["chat-sessions"] });
      }
      await runChatSession({
          input_message: userInput,
          session_id: requestSessionId,
          selected_agent_version_ids: team.map((agent) => agent.version_id),
          ...settings,
          agent_assignments: hasAssignments ? assignments : undefined,
          execution_mode: isSingleAgent ? "single_agent" : hasAssignments ? "sequential" : "auto_graph",
        },
        (event, data) => {
          if (controller.signal.aborted || event === "heartbeat") return;
          if (event === "run.started") shortcuts.remember(selectedVersionIds);
          const seq = Number(data.seq ?? 0);
          if (seq) {
            if (seenSeqRef.current.has(seq)) return;
            seenSeqRef.current.add(seq);
          }
          if (data.usage && typeof data.usage === "object") setUsage(usageLabel(data.usage as Record<string, unknown>));
          if (!event.endsWith(".delta")) {
            const nextEvent = toStreamEvent(event, data);
            setStreamEvents((items) => appendVisibleStreamEvent(items, nextEvent));
            setLiveStatus(formatStreamEvent(nextEvent));
          }
          if (typeof data.run_id === "string") {
            runId = data.run_id;
            activeRunId.current = runId;
          }
          if (event === "agent.token.delta") {
            const key = String(data.agent_version_id ?? data.agent_name ?? "agent");
            const token = String(data.token ?? "");
            setAgentDrafts((drafts) => ({ ...drafts, [key]: `${drafts[key] ?? ""}${token}` }));
          }
          if (event === "token.delta" && String(data.channel ?? "final") === "final") {
            assistant += String(data.token ?? "");
            updateAssistantMessage(assistant);
          }
          if (event === "run.completed" || event === "run.failed" || event === "guardrail.blocked") terminal = true;
          if (event === "guardrail.blocked" || event === "run.failed") {
            if (event === "run.failed") setRetryInput(userInput);
            const notice = formatTerminalMessage(event, data);
            assistant = data.status === "cancelled" && assistant ? assistant + "\n\n" + notice : notice;
            updateAssistantMessage(assistant, { failed: true, run_id: event === "run.failed" ? runId : undefined });
          }
          if (event === "run.completed") {
            assistant = String(data.final_answer ?? assistant);
            const ragReferences = normalizeRagReferences(data.rag_references);
            updateAssistantMessage(assistant, {
              run_id: typeof data.run_id === "string" ? data.run_id : runId || undefined,
              rag_references: ragReferences,
            });
            if (Array.isArray(data.failed_version_ids) && data.failed_version_ids.length) {
              showToast({ kind: "warning", title: "일부 답변 실패", message: "답변 비교에서 실패한 에이전트를 다시 선택할 수 있습니다." });
            }
            setLiveStatus("완료");
            void queryClient.invalidateQueries({ queryKey: ["chat-session-messages", requestSessionId] });
            void queryClient.invalidateQueries({ queryKey: ["chat-session-agents", requestSessionId] });
            void queryClient.invalidateQueries({ queryKey: ["chat-sessions"] });
          }
        },
        { signal: controller.signal },
      );
      if (runId && !controller.signal.aborted) setTraceId(runId);
    } catch (error) {
      if (controller.signal.aborted || terminal) return;
      if (runId) {
        const result = await getRunTrace(runId).catch(() => null);
        if (controller.signal.aborted) return;
        setTraceId(runId);
        if (result?.run.status === "completed") {
          updateAssistantMessage(result.run.final_answer, { run_id: runId });
          setLiveStatus("완료");
          void queryClient.invalidateQueries({ queryKey: ["chat-session-messages", requestSessionId] });
          void queryClient.invalidateQueries({ queryKey: ["chat-sessions"] });
          return;
        }
      }
      if (!runId) {
        void hub.refetch();
        setInput(previous => previous || userInput);
      }
      setRetryInput(userInput);
      const reason = error instanceof Error ? error.message : "스트림 연결에 실패했습니다.";
      const notice = runId ? "연결이 끊어졌습니다. 실행 기록에서 결과를 확인하세요." : reason;
      setLiveStatus(notice);
      updateAssistantMessage(assistant ? `${assistant}\n\n${notice}` : notice, { failed: true, run_id: runId || undefined });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setRunning(false);
      }
    }
  }

  function prepareRetry(ids: string[], question: string) {
    const agents = ids.flatMap(id => availableAgents.filter(a => a.version_id === id).slice(0, 1));
    if (running || restoring || agents.length !== ids.length || agents.length > maxSelectedAgents) {
      window.alert("실행 중이거나 현재 선택할 수 없는 에이전트입니다.");
      return false;
    }
    if (input.trim() && input !== question && !window.confirm("작성 중인 질문을 이전 질문으로 바꿀까요?")) return false;
    setSelected(agents);
    setInput(question);
    setRetryInput("");
    requestAnimationFrame(() => composer.current?.focus());
    return true;
  }

  async function stopReceiving() {
    const controller = abortRef.current;
    const id = activeRunId.current;
    if (!controller || stopping) return;
    if (id) {
      setStopping(true);
      try {
        const result = await apiFetch<{status: string}>(`/api/runs/${id}/cancel`, { method: "POST" });
        if (controller !== abortRef.current || result.status !== "cancelled") return;
      } catch {
        showToast({ kind: "warning", title: "중지 요청 실패", message: "실행 기록에서 상태를 확인하세요." });
        return;
      } finally {
        setStopping(false);
      }
    }
    controller.abort();
    setTraceId(activeRunId.current);
    setRetryInput(messages[messages.length - 2]?.content ?? "");
    setMessages((items) => items.map((item, index) => index === items.length - 1
      ? { ...item, failed: true, run_id: id, content: [item.content, id ? "실행을 취소했습니다." : "응답 수신을 중지했습니다."].filter(Boolean).join("\n\n") }
      : item));
    setRunning(false);
  }

  function toggleAgent(versionId: string) {
    if (selectedVersionIds.includes(versionId)) {
      remove(versionId);
      return;
    }
    const agent = availableAgents.find((item) => item.version_id === versionId);
    if (agent && selected.length < maxSelectedAgents) {
      setSelected([...selected, agent]);
      setChanges([]);
    }
  }

  function toggleDateGroup(key: string) {
    setExpandedDateKeys((keys) => {
      const next = new Set(keys);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      void runChat();
    }
  }

  return (
    <div
      className={`grid h-full min-h-0 grid-cols-[minmax(0,1fr)] bg-white ${
        showSidePanel ? "xl:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_420px]" : ""
      }`}
    >
      <section className="flex min-h-0 min-w-0 flex-col">
        {messages.length > 0 && (
          <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4">
            <h2 className="truncate text-sm font-semibold">{messages[0].content}</h2>
            <button
              className="button h-9 shrink-0 text-xs"
              onClick={() => {
                setReferencePanel(null);
                setShowTrace((value) => !value);
              }}
              aria-expanded={showTrace}
            >
              <PanelRight size={15} /> 실행 기록
            </button>
          </header>
        )}
        {!running && <ChatReleaseNotice changes={changes}
          onReplace={() => setPickerOpen(true)}
          onDismiss={() => setChanges([])}
          onReset={() => {
            setSessionId(null);
            onSessionChange?.(null);
            setSelected([]);
            setSettings(defaults);
            setChanges([]);
            setMessages([]);
            setParticipants([]);
            setTraceId(null);
            setReferencePanel(null);
            setShowTrace(false);
            setStreamEvents([]);
            setUsage("");
            setRetryInput("");
            setPickerOpen(true);
          }}/>}
        {pickerOpen && (
          <ChatAgentPicker agents={availableAgents} selected={selectedVersionIds} limit={maxSelectedAgents}
            favorites={shortcuts.favorites} onFavorite={shortcuts.toggleFavorite} onToggle={toggleAgent}
            onClose={() => {
              setPickerOpen(false);
              requestAnimationFrame(() => composer.current?.focus());
            }} />
        )}

        <div className="min-h-0 flex-1 overflow-y-auto bg-white">
          <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col px-4 py-4 sm:py-8 2xl:max-w-6xl">
            {restoreFailed ? (
              <div role="alert" className="m-auto text-center text-sm text-slate-600">
                <p>대화를 불러오지 못했습니다.</p>
                <button className="button mt-3" onClick={() => {
                  if (history.isError) void history.refetch();
                  if (selection.isError && restoreAgents) void selection.refetch();
                }}>다시 시도</button>
              </div>
            ) : restoring ? (
              <ChatHistoryLoading />
            ) : messages.length === 0 ? (
              <div className="flex flex-1 items-center justify-center">
                <ChatQuickStart
                  selected={selected}
                  modeLabel={hasAssignments ? "업무 지정" : "자동 협업"}
                  available={availableAgents}
                  recent={shortcuts.recent}
                  favorites={shortcuts.favorites}
                  hasInput={Boolean(input.trim())}
                  onChoose={(id) => { toggleAgent(id); composer.current?.focus(); }}
                  isSingleAgent={isSingleAgent}
                  onOpenAgentPicker={() => setPickerOpen(true)}
                  onOpenHub={onOpenHub}
                  onOpenStudio={onOpenStudio}
                  onUseExample={(value) => { setInput(value); composer.current?.focus(); }}
                />
              </div>
            ) : (
              <div className="space-y-5">
                {chatDateGroups.map((group) => {
                  const expanded = group.isToday || expandedDateKeys.has(group.key);
                  return (
                    <div key={group.key} className="space-y-5">
                      <ChatDateDivider
                        count={group.items.length}
                        expanded={expanded}
                        isToday={group.isToday}
                        label={group.label}
                        onToggle={() => toggleDateGroup(group.key)}
                      />
                      {expanded ? (
                        group.items.map(({ message, index }) => {
                          const isPendingAssistant =
                            running && index === messages.length - 1 && message.role === "assistant" && !message.content.trim();
                          return isPendingAssistant ? (
                            <PendingAssistantRow
                              key={`${message.role}-${index}`}
                              isSingleAgent={isSingleAgent}
                              liveStatus={liveStatus}
                              selectedAgents={selected.map(agentSelectionLabel)}
                              streamEvents={streamEvents}
                            />
                          ) : (
                            <StableMessageRow
                              key={message.id ?? `${message.role}-${index}`}
                              message={message}
                              index={index}
                              onRetryAgent={prepareRetry}
                              onOpenTrace={setTraceModalRunId}
                              onOpenReferences={openReferences}
                            />
                          );
                        })
                      ) : (
                        <CollapsedChatDateSummary count={group.items.length} onOpen={() => toggleDateGroup(group.key)} />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="shrink-0 bg-white px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 md:px-5">
          <div className="chat-composer mx-auto w-full max-w-4xl rounded-2xl border border-slate-300 bg-white p-2 shadow-sm">
            {running && (
              <div role="status" className="flex gap-3 overflow-x-auto px-2 pb-2 text-xs text-slate-600">
                {participants.map((agent) => {
                  const event = [...streamEvents].reverse().find((item) => item.agent_name === agent.name);
                  const status = event ? formatStreamEvent(event).replace(agent.name, "").trim()
                    : agentDrafts[agent.version_id] ? "작성 중" : "대기 중";
                  return <span key={agent.version_id} className="shrink-0">{agent.name} · {status}</span>;
                })}
              </div>
            )}
            {usage && <div className="text-xs text-slate-600">{usage}</div>}
            {retryInput && !running && !input && (
              <button className="button mb-2 text-sm" onClick={() => {
                setInput(retryInput);
                setRetryInput("");
                composer.current?.focus();
              }}>이전 질문 다시 불러오기</button>
            )}
            {selected.length > 0 && (
              <div className="mb-1 flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto px-1 pt-1">
                {team.map((agent, index) => (
                  <span
                    key={agent.version_id}
                    className="inline-flex min-h-8 max-w-full items-center gap-1 border border-slate-200 bg-slate-50 pl-2 text-xs text-slate-700"
                    style={{ borderRadius: 8 }}
                  >
                    <span className="min-w-0 max-w-64 truncate" title={hasAssignments ? assignments![index].task : agent.name}>
                      {hasAssignments && (index + 1) + ". "}
                      {agentSelectionLabel(agent)}
                      {hasAssignments && assignments![index].task && " · " + assignments![index].task}
                    </span>
                    <button className="grid size-8 shrink-0 place-items-center rounded-lg hover:bg-slate-200" disabled={running} onClick={() => remove(agent.version_id)} aria-label={`${agent.name} 제거`} title="제거">
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <textarea
              rows={1}
              ref={composer}
              className="block max-h-[min(10rem,25dvh)] min-h-12 w-full resize-none border-0 bg-transparent px-3 py-2.5 text-base placeholder:text-slate-500 md:text-sm"
              aria-label="메시지 입력"
              value={input}
              placeholder={selected.length ? "메시지 입력" : "질문을 입력하세요"}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onComposerKeyDown}
            />
            <div className="flex flex-wrap items-center gap-y-1">
              <button className="chat-action" title="에이전트 선택" aria-haspopup="dialog"
                aria-label={selected.length ? `선택 변경 ${selected.length}/${maxSelectedAgents}` : "보낼 에이전트 고르기"}
                disabled={restoring || running} onClick={() => setPickerOpen(true)}>
                <Bot size={19} />
                <span className="hidden sm:inline">에이전트</span>
                {selected.length > 0 && <span className="tabular-nums">{selected.length}/{maxSelectedAgents}</span>}
              </button>
              <ChatRunControls settings={settings} onChange={setSettings} running={running} agents={availableAgents} selected={selected} />
              {running ? (
                <button className="ml-auto grid size-11 shrink-0 place-items-center rounded-full bg-slate-900 text-white hover:bg-slate-700" onClick={stopReceiving}
                  disabled={stopping} aria-label="실행 중지" title="실행 중지"><Square size={16} fill="currentColor" /></button>
              ) : (
                <button className="ml-auto grid size-11 shrink-0 place-items-center rounded-full bg-slate-900 text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600" onClick={runChat}
                  disabled={restoring || !input.trim()} aria-label={selected.length ? "전송" : "보낼 에이전트 선택"}
                  title={selected.length ? "전송" : "보낼 에이전트 선택"}>
                  {selected.length || !input.trim() ? <ArrowUp size={21} /> : <BotMessageSquare size={20} />}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {showSidePanel ? (
        <ChatSidePanel title={referencePanel ? "문서 출처" : "실행 기록"} onClose={() => {
          setShowTrace(false);
          setReferencePanel(null);
        }}>
          {referencePanel ? (
            <DocumentReferencesPanel panel={referencePanel} onClose={() => setReferencePanel(null)} />
          ) : (
            <>
              {trace.isError && traceId && (
                <button className="button mb-2" onClick={() => void trace.refetch()}>실행 기록 다시 불러오기</button>
              )}
              <RunTracePanel trace={traceId ? trace.data ?? null : null} liveEvents={streamEvents} agentDrafts={agentDrafts} />
            </>
          )}
        </ChatSidePanel>
      ) : null}
      <RunTraceModal runId={traceModalRunId} onClose={() => setTraceModalRunId(null)} />
    </div>
  );
}

function sessionTitle(input: string) {
  const title = input.trim().replace(/\s+/g, " ");
  return title ? title.slice(0, 48) : "새 대화";
}

function normalizeRagReferences(value: unknown): RagReference[] {
  if (!Array.isArray(value)) return [];
  return value
    .map<RagReference | null>((item) => {
      if (!item || typeof item !== "object") return null;
      const reference = item as Record<string, unknown>;
      const promptAssetId = stringValue(reference.prompt_asset_id);
      const fileName = stringValue(reference.file_name);
      const content = stringValue(reference.content) || stringValue(reference.excerpt);
      if (!promptAssetId || !fileName || !content) return null;
      const normalized: RagReference = {
        reference_type: stringValue(reference.reference_type),
        agent_id: stringValue(reference.agent_id),
        agent_version_id: stringValue(reference.agent_version_id),
        agent_name: stringValue(reference.agent_name),
        tool_id: stringValue(reference.tool_id),
        tool_name: stringValue(reference.tool_name),
        tool_type: stringValue(reference.tool_type),
        query: stringValue(reference.query),
        prompt_asset_id: promptAssetId,
        file_name: fileName,
        chunk_index: numberValue(reference.chunk_index),
        score: numberValue(reference.score),
        start_line: numberValue(reference.start_line),
        end_line: numberValue(reference.end_line),
        heading_path: stringListValue(reference.heading_path),
        matched_keywords: stringListValue(reference.matched_keywords),
        matched_lines: matchedLinesValue(reference.matched_lines),
        content_truncated: booleanValue(reference.content_truncated),
        content,
      };
      return normalized;
    })
    .filter((item): item is RagReference => Boolean(item));
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}

function numberValue(value: unknown) {
  return typeof value === "number" ? value : 0;
}

function booleanValue(value: unknown) {
  return typeof value === "boolean" ? value : false;
}

function stringListValue(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function matchedLinesValue(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const line = numberValue(row.line);
      const text = stringValue(row.text);
      return line && text ? { line, text } : null;
    })
    .filter((item): item is { line: number; text: string } => Boolean(item));
}

function formatTerminalMessage(event: string, data: Record<string, unknown>) {
  if (event === "guardrail.blocked") {
    const stage = data.stage === "output" ? "출력" : "입력";
    const checks = Array.isArray(data.checks) ? data.checks : [];
    const reasons = checks
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const issue = item as { type?: unknown; message?: unknown };
        return typeof issue.message === "string" ? issue.message : typeof issue.type === "string" ? issue.type : "";
      })
      .filter(Boolean);
    const reasonText = reasons.length ? ` 감지 사유: ${reasons.join(" / ")}` : "";
    return `${stage} 내용이 가드레일에 의해 차단되었습니다.${reasonText}`;
  }
  const error = typeof data.error === "string" ? data.error : "";
  const errors = Array.isArray(data.errors) ? data.errors.filter((item) => typeof item === "string").join(", ") : "";
  const messages: Record<string, string> = {
    runtime_timeout: "실행 제한 시간을 초과했습니다.",
    runtime_unavailable: "실행 서버에 연결할 수 없습니다.",
    runtime_disconnected: "실행 서버 연결이 끊어졌습니다.",
    run_cancelled: "실행을 취소했습니다.",
    runtime_error: "실행 중 오류가 발생했습니다.",
    output_budget_exceeded: "출력 토큰 또는 예상 비용 한도에 도달했습니다.",
    all_agents_failed: "모든 에이전트가 실패했습니다. 답변 비교에서 다시 선택하세요.",
  };
  return messages[error || errors] || error || errors || "실행이 중단되었습니다.";
}

function ChatHistoryLoading() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="w-full max-w-xl text-center" role="status">
        <span className="sr-only">대화를 불러오는 중입니다.</span>
        <div className="mx-auto mb-3 h-10 w-10 motion-safe:animate-pulse border border-slate-200 bg-slate-100" style={{ borderRadius: 8 }} />
        <div className="mx-auto h-6 w-48 motion-safe:animate-pulse bg-slate-100" style={{ borderRadius: 6 }} />
        <div className="mx-auto mt-3 h-4 w-64 max-w-full motion-safe:animate-pulse bg-slate-100" style={{ borderRadius: 6 }} />
      </div>
    </div>
  );
}

function ChatDateDivider({
  count,
  expanded,
  isToday,
  label,
  onToggle,
}: {
  count: number;
  expanded: boolean;
  isToday: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <div className="sticky top-2 z-10 flex justify-center py-1">
      {isToday ? (
        <div
          className="inline-flex max-w-full items-center gap-2 border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm"
          style={{ borderRadius: 999 }}
        >
          <CalendarDays size={14} />
          <span className="truncate">{label}</span>
          <span className="text-slate-400">항상 펼침</span>
        </div>
      ) : (
        <button
          type="button"
          className="inline-flex max-w-full items-center gap-2 border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm transition-colors hover:border-slate-300 hover:bg-white"
          style={{ borderRadius: 999 }}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span className="truncate">{label}</span>
          <span className="text-slate-400">메시지 {count}개</span>
          <span className="text-slate-900">{expanded ? "접기" : "펼치기"}</span>
        </button>
      )}
    </div>
  );
}

function CollapsedChatDateSummary({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="mx-auto flex w-full max-w-xl items-center justify-center gap-2 border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-xs font-medium text-slate-500 transition-colors hover:border-slate-400 hover:bg-white hover:text-slate-700"
      style={{ borderRadius: 8 }}
      onClick={onOpen}
    >
      <ChevronRight size={14} />
      이전 날짜 메시지 {count}개 펼치기
    </button>
  );
}

function PendingAssistantRow({
  isSingleAgent,
  liveStatus,
  selectedAgents,
  streamEvents,
}: {
  isSingleAgent: boolean;
  liveStatus: string;
  selectedAgents: string[];
  streamEvents: StreamEvent[];
}) {
  const latestEvent = streamEvents[streamEvents.length - 1];
  const recentEvents = streamEvents.slice(-3);
  const title = isSingleAgent ? "답변 준비 중" : "에이전트 조율 중";
  const agentSummary = selectedAgents.length ? selectedAgents.join(", ") : "선택된 에이전트";
  const status = liveStatus === "대기 중" ? "요청 준비" : liveStatus;

  return (
    <div className="flex justify-start gap-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center bg-slate-900 text-xs font-semibold text-white" style={{ borderRadius: 8 }}>
        AI
      </div>
      <div className="min-w-0 max-w-[88%] border border-slate-200 bg-[#f7f7f5] px-4 py-3 text-sm text-slate-700 shadow-sm" style={{ borderRadius: 8 }}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-950">{title}</span>
          <span className="inline-flex h-6 items-center border border-slate-200 bg-white px-2 text-xs text-slate-500" style={{ borderRadius: 999 }}>
            {status}
          </span>
        </div>
        <div className="mt-2 truncate text-xs text-slate-500">{agentSummary}</div>
        <div className="mt-3 flex items-center gap-2">
          <span className="h-1.5 w-1.5 motion-safe:animate-pulse bg-slate-900" style={{ borderRadius: 999 }} />
          <span className="h-1.5 w-1.5 motion-safe:animate-pulse bg-slate-400 [animation-delay:150ms]" style={{ borderRadius: 999 }} />
          <span className="h-1.5 w-1.5 motion-safe:animate-pulse bg-slate-300 [animation-delay:300ms]" style={{ borderRadius: 999 }} />
          {latestEvent ? <span className="truncate text-xs text-slate-500">{formatStreamEvent(latestEvent)}</span> : null}
        </div>
        {streamEvents.some(e => e.tool_type === "rag" || e.tool_type === "grep")
          ? <DocumentProgress events={streamEvents} />
          : recentEvents.length ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {recentEvents.map((event) => (
              <span
                key={`${event.seq ?? event.event}-${event.tool_name ?? event.step ?? ""}`}
                className="inline-flex max-w-full items-center border border-slate-200 bg-white px-2 py-1 text-xs text-slate-500"
                style={{ borderRadius: 999 }}
              >
                <span className="truncate">{formatStreamEvent(event)}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
