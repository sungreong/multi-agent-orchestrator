import {
  Bot,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  PanelRight,
  Search,
  Send,
  X,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { streamPost } from "../api/client";
import {
  createChatSession,
  getRuntimeSettings,
  getRunTrace,
  listChatMessages,
  listChatSessionAgents,
  listHubAgents,
  listMineAgents,
} from "../api/endpoints";
import { ChatMessageRow } from "../components/ChatMessageRow";
import { ChatQuickStart } from "../components/ChatQuickStart";
import { DocumentReferencesPanel } from "../components/DocumentReferencesPanel";
import { RunTraceModal } from "../components/RunTraceModal";
import { RunTracePanel } from "../components/RunTracePanel";
import { useSelectedAgentsStore } from "../stores/selectedAgentsStore";
import { useToastStore } from "../stores/toastStore";
import type {
  Agent,
  AgentCard,
  ChatMessage,
  ChatSessionAgentsResponse,
  RagReference,
  RunTrace,
} from "../types/domain";
import { agentCardMeta, agentSelectionLabel, toHubAgentCard, toMyAgentCard } from "./agentCardUtils";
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
  run_id?: string | null;
  rag_references?: RagReference[];
};

const EMPTY_AGENTS: AgentCard[] = [];
const EMPTY_MINE_AGENTS: Agent[] = [];
const EMPTY_MESSAGES: ChatMessage[] = [];
const EMPTY_SESSION_AGENTS_RESPONSE: ChatSessionAgentsResponse = { selected_agents: [], notices: [] };

type Props = {
  activeSessionId?: string | null;
  restoreSessionId?: string | null;
  restoreToken?: number;
  onSessionChange?: (sessionId: string | null) => void;
  onHistoryChanged?: () => void;
  onOpenHub?: () => void;
  onOpenStudio?: () => void;
};

export function ChatPage({
  activeSessionId = null,
  restoreSessionId = null,
  restoreToken = 0,
  onSessionChange,
  onHistoryChanged,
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
  const { data: runtimeSettings } = useQuery({ queryKey: ["runtime-settings"], queryFn: getRuntimeSettings });
  const { data: hubAgentData = EMPTY_AGENTS } = useQuery({ queryKey: ["hub-agents"], queryFn: listHubAgents });
  const { data: mineData = EMPTY_MINE_AGENTS } = useQuery({ queryKey: ["mine-agents"], queryFn: listMineAgents });
  const {
    data: persistedMessages = EMPTY_MESSAGES,
    isFetching: isFetchingPersistedMessages,
    isSuccess: persistedMessagesLoaded,
  } = useQuery({
    queryKey: ["chat-session-messages", activeSessionId],
    queryFn: () => listChatMessages(activeSessionId!),
    enabled: Boolean(activeSessionId),
  });
  const { data: sessionAgentState = EMPTY_SESSION_AGENTS_RESPONSE, isSuccess: sessionAgentsLoaded } = useQuery({
    queryKey: ["chat-session-agents", activeSessionId],
    queryFn: () => listChatSessionAgents(activeSessionId!),
    enabled: Boolean(activeSessionId),
  });
  const [input, setInput] = useState("이 요구사항을 제품 관점에서 검토해줘.");
  const [messages, setMessages] = useState<Message[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(activeSessionId);
  const [trace, setTrace] = useState<RunTrace | null>(null);
  const [traceModalRunId, setTraceModalRunId] = useState<string | null>(null);
  const [streamEvents, setStreamEvents] = useState<StreamEvent[]>([]);
  const [agentDrafts, setAgentDrafts] = useState<Record<string, string>>({});
  const [referencePanel, setReferencePanel] = useState<{
    messageLabel: string;
    references: RagReference[];
  } | null>(null);
  const [liveStatus, setLiveStatus] = useState("대기 중");
  const [running, setRunning] = useState(false);
  const [showTrace, setShowTrace] = useState(false);
  const [showAgentPicker, setShowAgentPicker] = useState(false);
  const [agentPickerPlacement, setAgentPickerPlacement] = useState<"header" | "composer">("header");
  const [expandedDateKeys, setExpandedDateKeys] = useState<Set<string>>(() => new Set());
  const abortRef = useRef<AbortController | null>(null);
  const restoredMessagesRef = useRef("");
  const restoredSessionRef = useRef("");
  const resetSessionRef = useRef("");
  const seenSeqRef = useRef<Set<number>>(new Set());
  const hubAgents = useMemo(() => hubAgentData.map(toHubAgentCard), [hubAgentData]);
  const myAgentCards = useMemo(
    () => mineData.map(toMyAgentCard).filter((agent): agent is AgentCard => Boolean(agent)),
    [mineData],
  );
  const availableAgents = useMemo(
    () => uniqueAgentCardsByVersion([...myAgentCards, ...hubAgents]),
    [hubAgents, myAgentCards],
  );
  const sessionAgents = sessionAgentState.selected_agents;
  const sessionAgentNotices = sessionAgentState.notices;
  const isSingleAgent = selected.length === 1;
  const selectedVersionIds = selected.map((agent) => agent.version_id);
  const isRestoringHistory = Boolean(activeSessionId && activeSessionId === restoreSessionId && restoreToken);
  const showHistoryLoading = Boolean(isRestoringHistory && isFetchingPersistedMessages && !messages.length && !running);
  const showSidePanel = showTrace || Boolean(referencePanel);
  const chatDateGroups = useMemo(() => groupMessagesByLocalDate(messages), [messages]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (runtimeSettings?.max_selected_agents) {
      setMaxSelectedAgents(runtimeSettings.max_selected_agents);
    }
  }, [runtimeSettings?.max_selected_agents, setMaxSelectedAgents]);

  useEffect(() => {
    const resetKey = `${activeSessionId ?? "new"}:${restoreSessionId ?? "none"}:${restoreToken}`;
    if (resetSessionRef.current === resetKey) return;
    resetSessionRef.current = resetKey;
    setSessionId((current) => (current === activeSessionId ? current : activeSessionId));
    setTrace((current) => (current === null ? current : null));
    setTraceModalRunId((current) => (current === null ? current : null));
    setStreamEvents((items) => (items.length ? [] : items));
    setAgentDrafts((drafts) => (Object.keys(drafts).length ? {} : drafts));
    setReferencePanel((current) => (current === null ? current : null));
    setExpandedDateKeys((keys) => (keys.size ? new Set() : keys));
    if (!activeSessionId) {
      setMessages((items) => (items.length ? [] : items));
    } else if (activeSessionId === restoreSessionId && restoreToken) {
      setMessages((items) => (items.length ? [] : items));
    }
  }, [activeSessionId, restoreSessionId, restoreToken]);

  useEffect(() => {
    if (
      !activeSessionId ||
      activeSessionId !== restoreSessionId ||
      !restoreToken ||
      running ||
      isFetchingPersistedMessages ||
      !persistedMessagesLoaded
    ) {
      return;
    }
    const restoreKey = `${activeSessionId}:${restoreToken}`;
    if (restoredMessagesRef.current === restoreKey) return;
    restoredMessagesRef.current = restoreKey;
    const nextMessages = persistedMessages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      created_at: message.created_at,
      run_id: message.run_id,
      rag_references: normalizeRagReferences(message.rag_references ?? message.metadata_json?.rag_references),
    }));
    setMessages((items) => (sameMessages(items, nextMessages) ? items : nextMessages));
  }, [
    activeSessionId,
    restoreSessionId,
    restoreToken,
    isFetchingPersistedMessages,
    persistedMessages,
    persistedMessagesLoaded,
    running,
  ]);

  useEffect(() => {
    if (!activeSessionId || activeSessionId !== restoreSessionId || !restoreToken || !sessionAgentsLoaded) return;
    const restoreKey = `${activeSessionId}:${restoreToken}`;
    if (restoredSessionRef.current === restoreKey) return;
    restoredSessionRef.current = restoreKey;
    const currentVersionIds = useSelectedAgentsStore
      .getState()
      .selected.map((agent) => agent.version_id)
      .join("|");
    const nextVersionIds = sessionAgents.map((agent) => agent.version_id).join("|");
    if (currentVersionIds !== nextVersionIds) {
      setSelected(sessionAgents);
    }
    sessionAgentNotices.forEach((notice) => {
      showToast({
        kind: notice.type === "removed" ? "warning" : "info",
        title: notice.type === "removed" ? "에이전트 제거됨" : "에이전트 업데이트됨",
        message: notice.message,
        durationMs: 7000,
      });
    });
    if (sessionAgentNotices.length) {
      onHistoryChanged?.();
    }
  }, [
    activeSessionId,
    onHistoryChanged,
    restoreSessionId,
    restoreToken,
    sessionAgentNotices,
    sessionAgents,
    sessionAgentsLoaded,
    setSelected,
    showToast,
  ]);

  async function runChat() {
    if (!selected.length || !input.trim() || running) return;
    const userInput = input.trim();
    const submittedAt = new Date().toISOString();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    seenSeqRef.current = new Set();
    setInput("");
    setRunning(true);
    setTrace(null);
    setStreamEvents([]);
    setAgentDrafts({});
    setReferencePanel(null);
    setShowAgentPicker(false);
    setLiveStatus("연결 중");
    let assistant = "";
    let runId = "";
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
    try {
      let activeSessionId = sessionId;
      if (!activeSessionId) {
        const created = await createChatSession(sessionTitle(userInput));
        activeSessionId = created.id;
        setSessionId(created.id);
        onSessionChange?.(created.id);
        onHistoryChanged?.();
      }
      await streamPost(
        "/api/chat/runs/stream",
        {
          input_message: userInput,
          session_id: activeSessionId,
          selected_agent_version_ids: selected.map((agent) => agent.version_id),
          execution_mode: isSingleAgent ? "single_agent" : "all_selected_multi_agent",
        },
        (event, data) => {
          const seq = Number(data.seq ?? 0);
          if (seq) {
            if (seenSeqRef.current.has(seq)) return;
            seenSeqRef.current.add(seq);
          }
          const nextEvent = toStreamEvent(event, data);
          setStreamEvents((items) => appendVisibleStreamEvent(items, nextEvent));
          if (nextEvent.event !== "heartbeat") {
            setLiveStatus(formatStreamEvent(nextEvent));
          }
          if (typeof data.run_id === "string") runId = data.run_id;
          if (event === "agent.token.delta") {
            const key = String(data.agent_version_id ?? data.agent_name ?? "agent");
            const token = String(data.token ?? "");
            setAgentDrafts((drafts) => ({ ...drafts, [key]: `${drafts[key] ?? ""}${token}` }));
          }
          if (event === "token.delta" && String(data.channel ?? "final") === "final") {
            assistant += String(data.token ?? "");
            updateAssistantMessage(assistant);
          }
          if (event === "guardrail.blocked" || event === "run.failed") {
            assistant = formatTerminalMessage(event, data);
            updateAssistantMessage(assistant);
          }
          if (event === "run.completed") {
            assistant = String(data.final_answer ?? assistant);
            const ragReferences = normalizeRagReferences(data.rag_references);
            updateAssistantMessage(assistant, {
              run_id: typeof data.run_id === "string" ? data.run_id : runId || undefined,
              rag_references: ragReferences,
            });
            setLiveStatus("완료");
            void queryClient.invalidateQueries({ queryKey: ["chat-session-messages", activeSessionId] });
            void queryClient.invalidateQueries({ queryKey: ["chat-session-agents", activeSessionId] });
            onHistoryChanged?.();
          }
        },
        { signal: controller.signal },
      );
      if (runId) setTrace(await getRunTrace(runId));
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      assistant = error instanceof Error ? error.message : "스트림 연결에 실패했습니다.";
      updateAssistantMessage(assistant);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setRunning(false);
      }
    }
  }

  function selectAgentVersions(versionIds: string[]) {
    const agentsByVersionId = new Map<string, AgentCard>();
    availableAgents.forEach((agent) => {
      if (!agentsByVersionId.has(agent.version_id)) {
        agentsByVersionId.set(agent.version_id, agent);
      }
    });
    setSelected(versionIds.map((versionId) => agentsByVersionId.get(versionId)).filter(Boolean) as AgentCard[]);
  }

  function toggleAgent(versionId: string) {
    const agent = availableAgents.find((item) => item.version_id === versionId);
    if (!agent) return;

    if (selectedVersionIds.includes(versionId)) {
      const next = selected
        .filter((item) => item.version_id !== versionId)
        .map((item) => item.version_id);
      selectAgentVersions(next);
      showToast({
        kind: "info",
        title: `${agent.name} 제거됨`,
        message: `현재 ${next.length}/${maxSelectedAgents}개 에이전트가 선택되어 있습니다.`,
      });
      return;
    }

    if (selected.length >= maxSelectedAgents) {
      showToast({
        kind: "warning",
        title: `최대 ${maxSelectedAgents}개까지 선택할 수 있어요`,
        message: "다른 에이전트를 제거한 뒤 다시 추가하세요.",
        durationMs: 6000,
      });
      return;
    }

    const next = [...selectedVersionIds, versionId];
    selectAgentVersions(next);
    showToast({
      kind: "success",
      title: `${agent.name} 추가됨`,
      message: `현재 ${next.length}/${maxSelectedAgents}개 에이전트가 선택되어 있습니다.`,
    });
  }

  function removeAgent(agent: AgentCard) {
    remove(agent.version_id);
    showToast({
      kind: "info",
      title: `${agent.name} 제거됨`,
      message: `현재 ${selected.filter((item) => item.version_id !== agent.version_id).length}/${maxSelectedAgents}개 에이전트가 선택되어 있습니다.`,
    });
  }

  function openAgentPicker(placement: "header" | "composer") {
    setAgentPickerPlacement(placement);
    setShowAgentPicker(true);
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
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void runChat();
    }
  }

  return (
    <div
      className={`grid h-full min-h-0 bg-white ${
        showSidePanel ? "xl:grid-cols-[minmax(0,1fr)_360px] 2xl:grid-cols-[minmax(0,1fr)_420px]" : ""
      }`}
    >
      <section className="flex min-h-0 flex-col">
        <header className="relative flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold">{isSingleAgent ? "Agent Chat" : "Multi-agent Chat"}</div>
            <div className="truncate text-xs text-slate-500">
              {selected.length ? selected.map(agentSelectionLabel).join(", ") : "에이전트 미선택"}
            </div>
          </div>
          <div className="relative flex shrink-0 items-center gap-2">
            <button
              className="button h-9 px-2.5 text-xs"
              onClick={() => {
                setAgentPickerPlacement("header");
                setShowAgentPicker((value) => !value);
              }}
            >
              <Bot size={15} />
              {selected.length ? `${selected.length}/${maxSelectedAgents}` : "Agent"}
              <ChevronDown size={14} />
            </button>
            <button
              className={`button h-9 px-2.5 text-xs ${showTrace ? "border-slate-900 bg-slate-900 text-white" : ""}`}
              onClick={() => {
                setReferencePanel(null);
                setShowTrace((value) => !value);
              }}
              title="Trace"
            >
              <PanelRight size={15} />
            </button>
            {showAgentPicker && agentPickerPlacement === "header" ? (
              <div
                className="absolute right-0 top-11 z-20 w-[min(28rem,calc(100vw-2rem))] border border-slate-200 bg-white p-2 shadow-lg"
                style={{ borderRadius: 8 }}
              >
                <AgentPickerPanel
                  agents={availableAgents}
                  selectedVersionIds={selectedVersionIds}
                  selectedCount={selected.length}
                  maxSelectedAgents={maxSelectedAgents}
                  onToggle={toggleAgent}
                />
              </div>
            ) : null}
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto bg-white">
          <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col px-4 py-8 2xl:max-w-6xl">
            {showHistoryLoading ? (
              <ChatHistoryLoading />
            ) : messages.length === 0 ? (
              <div className="flex flex-1 items-center justify-center">
                <ChatQuickStart
                  selected={selected}
                  maxSelectedAgents={maxSelectedAgents}
                  isSingleAgent={isSingleAgent}
                  onOpenAgentPicker={() => openAgentPicker("composer")}
                  onOpenHub={onOpenHub}
                  onOpenStudio={onOpenStudio}
                  onUseExample={(value) => setInput(value)}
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
                            <ChatMessageRow
                              key={message.id ?? `${message.role}-${index}`}
                              message={message}
                              onOpenTrace={(runId) => setTraceModalRunId(runId)}
                              onOpenReferences={(references) => {
                                setShowTrace(false);
                                setReferencePanel({
                                  messageLabel: `답변 ${index + 1}`,
                                  references,
                                });
                              }}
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

        <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3">
          <div className="mx-auto w-full max-w-5xl 2xl:max-w-6xl">
            <div className="mb-2 flex min-h-7 items-center gap-2 overflow-x-auto">
              {selected.length ? (
                selected.map((agent) => (
                  <span
                    key={agent.version_id}
                    className="inline-flex h-7 max-w-56 shrink-0 items-center gap-1.5 border border-slate-200 bg-slate-50 px-2 text-xs text-slate-700"
                    style={{ borderRadius: 8 }}
                  >
                    <span className="truncate">{agentSelectionLabel(agent)}</span>
                    <button onClick={() => removeAgent(agent)} title="제거">
                      <X size={12} />
                    </button>
                  </span>
                ))
              ) : (
                <span className="inline-flex items-center gap-2 text-xs text-slate-500">
                  에이전트 미선택
                  <button className="button h-7 px-2 text-xs" onClick={() => openAgentPicker("composer")}>
                    <Bot size={13} /> 에이전트 추가
                  </button>
                  {onOpenHub ? (
                    <button className="button h-7 px-2 text-xs" onClick={onOpenHub}>
                      <Building2 size={13} /> Hub
                    </button>
                  ) : null}
                </span>
              )}
            </div>
            {showAgentPicker && agentPickerPlacement === "composer" ? (
              <div className="mb-2 border border-slate-200 bg-white p-2 shadow-sm" style={{ borderRadius: 8 }}>
                <AgentPickerPanel
                  agents={availableAgents}
                  selectedVersionIds={selectedVersionIds}
                  selectedCount={selected.length}
                  maxSelectedAgents={maxSelectedAgents}
                  onToggle={toggleAgent}
                />
              </div>
            ) : null}
            <div className="flex items-end gap-2 border border-slate-300 bg-white p-2 shadow-sm" style={{ borderRadius: 8 }}>
              <textarea
                className="max-h-40 min-h-12 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-sm outline-none"
                value={input}
                placeholder="메시지 입력"
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={onComposerKeyDown}
              />
              <button
                className="button button-primary h-10 w-10 shrink-0 p-0"
                onClick={runChat}
                disabled={running || !selected.length || !input.trim()}
                title="전송"
              >
                <Send size={17} />
              </button>
            </div>
          </div>
        </div>
      </section>

      {showSidePanel ? (
        <aside className="fixed inset-y-0 right-0 z-30 w-[min(24rem,100vw)] overflow-y-auto border-l border-slate-200 bg-[#fafaf8] p-4 shadow-xl xl:static xl:z-auto xl:w-auto xl:shadow-none">
          <button
            className="button mb-3 h-9 text-xs xl:hidden"
            onClick={() => {
              setShowTrace(false);
              setReferencePanel(null);
            }}
          >
            <X size={14} /> 닫기
          </button>
          {referencePanel ? (
            <DocumentReferencesPanel panel={referencePanel} onClose={() => setReferencePanel(null)} />
          ) : (
            <RunTracePanel trace={trace} liveEvents={streamEvents} agentDrafts={agentDrafts} />
          )}
        </aside>
      ) : null}
      <RunTraceModal runId={traceModalRunId} onClose={() => setTraceModalRunId(null)} />
    </div>
  );
}

function sessionTitle(input: string) {
  const title = input.trim().replace(/\s+/g, " ");
  return title ? title.slice(0, 48) : "새 대화";
}

function uniqueAgentCardsByVersion(agents: AgentCard[]) {
  const seen = new Set<string>();
  return agents.filter((agent) => {
    if (seen.has(agent.version_id)) return false;
    seen.add(agent.version_id);
    return true;
  });
}

function sameMessages(current: Message[], next: Message[]) {
  if (current.length !== next.length) return false;
  return current.every(
    (message, index) =>
      message.role === next[index].role &&
      message.content === next[index].content &&
      message.created_at === next[index].created_at &&
      message.run_id === next[index].run_id &&
      ragReferenceKey(message.rag_references) === ragReferenceKey(next[index].rag_references),
  );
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

function ragReferenceKey(references: RagReference[] = []) {
  return references
    .map((reference) =>
      [
        reference.agent_version_id ?? "",
        reference.prompt_asset_id,
        reference.chunk_index,
        reference.start_line ?? 0,
        reference.end_line ?? 0,
        reference.score,
        reference.content.slice(0, 40),
      ].join(":"),
    )
    .join("|");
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
  return error || errors || "실행이 중단되었습니다.";
}

function AgentPickerPanel({
  agents,
  selectedVersionIds,
  selectedCount,
  maxSelectedAgents,
  onToggle,
}: {
  agents: AgentCard[];
  selectedVersionIds: string[];
  selectedCount: number;
  maxSelectedAgents: number;
  onToggle: (versionId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const selectedSet = new Set(selectedVersionIds);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleAgents = normalizedQuery
    ? agents.filter((agent) =>
        [
          agent.name,
          agent.short_description,
          agent.long_description,
          agentCardMeta(agent),
          agent.source === "mine" ? "내 작업 초안" : "공통 Hub 공식",
        ].some((value) => value.toLowerCase().includes(normalizedQuery)),
      )
    : agents;
  const sortedAgents = [...visibleAgents].sort((a, b) => {
    const selectedDelta = Number(selectedSet.has(b.version_id)) - Number(selectedSet.has(a.version_id));
    return selectedDelta || a.name.localeCompare(b.name, "ko-KR");
  });

  return (
    <div>
      <div className="mb-2 flex items-center justify-between px-2 text-xs text-slate-500">
        <span>Agents</span>
        <span>{selectedCount}/{maxSelectedAgents}</span>
      </div>
      <div className="search-field mb-2">
        <Search className="search-field-icon" size={14} />
        <input
          className="input search-field-input-sm h-9 text-xs"
          placeholder="에이전트 검색"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="max-h-72 overflow-y-auto">
        {sortedAgents.map((agent) => {
          const checked = selectedSet.has(agent.version_id);
          return (
            <button
              key={agent.version_id}
              className="grid w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-2 px-2 py-2 text-left text-sm hover:bg-slate-50"
              style={{ borderRadius: 6 }}
              onClick={() => onToggle(agent.version_id)}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center border ${
                  checked ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"
                }`}
                style={{ borderRadius: 4 }}
              >
                {checked ? <Check size={12} /> : null}
              </span>
              <span className="min-w-0">
                <span className="block truncate">{agentSelectionLabel(agent)}</span>
                <span className="block truncate text-xs text-slate-500">{agent.short_description}</span>
              </span>
              <span className="max-w-32 truncate text-right text-xs text-slate-400">{agentCardMeta(agent)}</span>
            </button>
          );
        })}
        {!agents.length ? <div className="px-2 py-3 text-sm text-slate-500">선택할 에이전트가 없습니다.</div> : null}
        {agents.length && !visibleAgents.length ? (
          <div className="px-2 py-3 text-sm text-slate-500">검색 결과가 없습니다.</div>
        ) : null}
      </div>
    </div>
  );
}

function ChatHistoryLoading() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="w-full max-w-xl text-center">
        <div className="mx-auto mb-3 h-10 w-10 animate-pulse border border-slate-200 bg-slate-100" style={{ borderRadius: 8 }} />
        <div className="mx-auto h-6 w-48 animate-pulse bg-slate-100" style={{ borderRadius: 6 }} />
        <div className="mx-auto mt-3 h-4 w-64 animate-pulse bg-slate-100" style={{ borderRadius: 6 }} />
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
          <span className="h-1.5 w-1.5 animate-pulse bg-slate-900" style={{ borderRadius: 999 }} />
          <span className="h-1.5 w-1.5 animate-pulse bg-slate-400 [animation-delay:150ms]" style={{ borderRadius: 999 }} />
          <span className="h-1.5 w-1.5 animate-pulse bg-slate-300 [animation-delay:300ms]" style={{ borderRadius: 999 }} />
          {latestEvent ? <span className="truncate text-xs text-slate-500">{formatStreamEvent(latestEvent)}</span> : null}
        </div>
        {recentEvents.length ? (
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
