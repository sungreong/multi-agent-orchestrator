import { BookOpen, Check, Copy, ListTree } from "lucide-react";
import { useState } from "react";
import { copyText } from "../utils/clipboard";
import type { RagReference } from "../types/domain";
import { MarkdownViewer } from "./MarkdownViewer";

type ChatMessage = {
  role: "user" | "assistant" | "system";
  content: string;
  run_id?: string | null;
  rag_references?: RagReference[];
};

type Props = {
  message: ChatMessage;
  onOpenReferences: (references: RagReference[]) => void;
  onOpenTrace?: (runId: string) => void;
};

export function ChatMessageRow({ message, onOpenReferences, onOpenTrace }: Props) {
  const isUser = message.role === "user";
  const references = message.rag_references ?? [];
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
          AI
        </div>
      ) : null}
      <div
        className={`chat-message-bubble min-w-0 px-4 py-3 text-sm leading-6 ${
          isUser ? "bg-slate-900 text-white" : "bg-[#f4f4f2] text-slate-900"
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
        {(!isUser && message.content.trim()) || (!isUser && references.length) || (!isUser && runId) ? (
          <div className={`mt-3 flex flex-wrap items-center gap-2 ${isUser ? "justify-end" : "justify-start"}`}>
            {!isUser && message.content.trim() ? (
              <button
                className="inline-flex h-8 items-center gap-1.5 border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-slate-300"
                style={{ borderRadius: 8 }}
                onClick={copyAnswer}
                type="button"
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? "복사됨" : "복사"}
              </button>
            ) : null}
            {!isUser && references.length ? (
              <button
                className="inline-flex h-8 items-center gap-1.5 border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-slate-300"
                style={{ borderRadius: 8 }}
                onClick={() => onOpenReferences(references)}
                type="button"
              >
                <BookOpen size={14} /> 참고 문서 {references.length}
              </button>
            ) : null}
            {!isUser && runId && onOpenTrace ? (
              <button
                className="inline-flex h-8 min-w-24 items-center justify-center gap-1.5 border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-slate-300"
                style={{ borderRadius: 8 }}
                aria-label="에이전트 호출 상세 열기"
                onClick={() => onOpenTrace(runId)}
                title="에이전트 호출 상세"
                type="button"
              >
                <ListTree size={14} /> 호출 상세
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
