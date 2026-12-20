import { RunAnswers } from "./RunAnswers";
import { Bot, BookOpen, Check, Copy, ListTree } from "lucide-react";
import { useState } from "react";
import { copyText } from "../utils/clipboard";
import type { RagReference } from "../types/domain";
import { IncidentReport } from "./IncidentReport";
import { AnswerFeedback } from "./AnswerFeedback";
import { MarkdownViewer } from "./MarkdownViewer";

type ChatMessage = {
  role: "user" | "assistant" | "system";
  content: string;
  failed?: boolean;
  run_id?: string | null;
  rag_references?: RagReference[];
};

type Props = {
  message: ChatMessage;
  index?: number;
  onOpenReferences: (references: RagReference[], index: number) => void;
  onRetryAgent?: (ids: string[], question: string) => boolean;
  onOpenTrace?: (runId: string) => void;
};

export function ChatMessageRow({ message, index = 0, onOpenReferences, onOpenTrace, onRetryAgent }: Props) {
  const isUser = message.role === "user";
  const references = message.rag_references ?? [];
  const documents = new Map<string, RagReference[]>();
  for (const reference of references) {
    const key = (reference.agent_version_id ?? "") + ":" + reference.prompt_asset_id;
    if (!documents.has(key)) documents.set(key, []);
    documents.get(key)!.push(reference);
  }
  const runId = message.run_id ?? "";
  const [copied, setCopied] = useState(false);

  async function copyAnswer() {
    await copyText(message.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <div className={`flex w-full min-w-0 gap-3 ${isUser ? "justify-end" : "justify-start"}`}>
      {!isUser ? (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center bg-slate-900 text-xs font-semibold text-white" style={{ borderRadius: 8 }}>
          <Bot size={19} aria-label="에이전트" />
        </div>
      ) : null}
      <div
        className={`chat-message-bubble min-w-0 text-sm leading-6 ${
          isUser ? "bg-slate-900 px-4 py-3 text-white" : "pt-1 text-slate-900"
        }`}
        style={{ borderRadius: 8 }}
      >
        <div
          className={`chat-message-body ${isUser ? "chat-message-body-user" : "chat-message-body-assistant"}`}
        >
          <MarkdownViewer
            content={message.content}
            tone={isUser ? "user" : "assistant"}
            showCopy={false}
            preserveLineBreaks={isUser}
          />
        </div>
        {!isUser && documents.size > 0 && (
          <div className="mt-3 flex min-w-0 flex-wrap gap-1.5">
            {Array.from(documents.entries()).slice(0, 3).map(([key, refs]) => {
              const source = refs.find(r => r.start_line) ?? refs[0];
              return (
                <button key={key} type="button" onClick={() => onOpenReferences(refs, index)}
                  className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 hover:border-teal-600 focus-visible:ring-2 focus-visible:ring-teal-700">
                  <BookOpen size={14} className="shrink-0" aria-hidden />
                  <span className="truncate">{source.file_name}</span>
                  {source.start_line ? <span className="shrink-0 text-teal-800">{source.start_line}
                    {source.end_line && source.end_line !== source.start_line ? "–" + source.end_line : ""}줄</span> : null}
                </button>
              );
            })}
          </div>
        )}
        {(!isUser && message.content.trim()) || (!isUser && references.length) || (!isUser && runId) ? (
          <div className={`mt-2 flex flex-wrap items-center gap-0.5 ${isUser ? "justify-end" : "justify-start"}`}>
            {!isUser && message.content.trim() ? (
              <button
                className="chat-action"
                title={copied ? "복사됨" : "답변 복사"}
                aria-label={copied ? "복사됨" : "답변 복사"}
                onClick={copyAnswer}
                type="button"
              >
                {copied ? <Check size={17} className="text-teal-700" /> : <Copy size={17} />}
                <span className="sr-only" role="status">{copied ? "복사됨" : ""}</span>
              </button>
            ) : null}
            {!isUser && references.length ? (
              <button
                className="chat-action"
                onClick={() => onOpenReferences(references, index)}
                type="button"
              >
                <BookOpen size={14} /> 참고 문서 {documents.size}
              </button>
            ) : null}
            {!isUser && runId && onRetryAgent && <RunAnswers runId={runId} onRetry={onRetryAgent} />}
            {!isUser && runId && <IncidentReport key={runId} runId={runId}/>}
            {!isUser && runId && !message.failed ? <AnswerFeedback runId={runId} /> : null}
            {!isUser && runId && onOpenTrace ? (
              <button
                className="chat-action"
                aria-label="에이전트 호출 상세 열기"
                onClick={() => onOpenTrace(runId)}
                title="에이전트 호출 상세"
                type="button"
              >
                <ListTree size={17} />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
