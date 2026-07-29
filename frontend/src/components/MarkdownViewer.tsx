import { Check, Clipboard } from "lucide-react";
import { isValidElement, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { copyText } from "../utils/clipboard";

type MarkdownViewerProps = {
  content: string;
  tone?: "assistant" | "user";
  showCopy?: boolean;
  preserveLineBreaks?: boolean;
};

export function MarkdownViewer({
  content,
  tone = "assistant",
  showCopy = true,
  preserveLineBreaks = false,
}: MarkdownViewerProps) {
  const [copiedAll, setCopiedAll] = useState(false);
  const hasContent = content.trim().length > 0;

  async function copyAll() {
    await copyText(content);
    setCopiedAll(true);
    window.setTimeout(() => setCopiedAll(false), 1400);
  }

  return (
    <div
      className={`markdown-viewer markdown-viewer-${tone} ${
        preserveLineBreaks ? "markdown-viewer-preserve-breaks" : ""
      } group/markdown relative`}
    >
      {showCopy && hasContent ? (
        <button
          className="markdown-copy-button opacity-0 group-hover/markdown:opacity-100 focus:opacity-100"
          onClick={copyAll}
          type="button"
        >
          {copiedAll ? <Check size={13} /> : <Clipboard size={13} />}
          {copiedAll ? "복사됨" : "복사"}
        </button>
      ) : null}
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          pre: ({ children }) => <PreBlock>{children}</PreBlock>,
          code: ({ className, children, ...props }) => (
            <code className={className} {...props}>
              {children}
            </code>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function PreBlock({ children }: { children?: ReactNode }) {
  const codeElement = Array.isArray(children) ? children[0] : children;
  if (isValidElement<{ className?: string; children?: ReactNode }>(codeElement)) {
    const className = codeElement.props.className ?? "";
    const code = nodeText(codeElement.props.children).replace(/\n$/, "");
    const language = className.replace("language-", "") || "text";
    return <CodeBlock code={code} className={className} language={language} />;
  }
  return <pre>{children}</pre>;
}

function CodeBlock({ code, className, language }: { code: string; className: string; language: string }) {
  const [copied, setCopied] = useState(false);

  async function copyCode() {
    await copyText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <div className="markdown-code-block">
      <div className="markdown-code-toolbar">
        <span>{language}</span>
        <button onClick={copyCode} type="button">
          {copied ? <Check size={13} /> : <Clipboard size={13} />}
          {copied ? "복사됨" : "복사"}
        </button>
      </div>
      <pre>
        <code className={className}>{code}</code>
      </pre>
    </div>
  );
}

function nodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children);
  return "";
}
