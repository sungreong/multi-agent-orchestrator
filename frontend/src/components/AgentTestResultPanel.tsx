import { Check, CheckCircle2, Copy, FileText, FlaskConical, Wrench, XCircle } from "lucide-react";
import { useState } from "react";
import { MarkdownViewer } from "./MarkdownViewer";

type ToolResult = {
  tool_id?: string;
  tool_name: string;
  tool_type?: string;
  input?: unknown;
  ok: boolean;
  output_text?: string;
  result?: unknown;
  error?: string;
  elapsed_ms?: number;
};

export type AgentTestResult = {
  tested_documents?: Array<{ file_name: string; checksum: string; usage_mode: "rag" | "prompt_context" | "system_prompt" }>;
  output: string;
  compiled_prompt_preview?: string;
  model_config?: Record<string, unknown>;
  prompt_asset_count?: number;
  tool_count?: number;
  tool_results?: ToolResult[];
  used_real_model?: boolean;
};

export function AgentTestResultPanel({ result }: { result: AgentTestResult }) {
  const [copied, setCopied] = useState(false);
  const model = result.model_config ?? {};
  const provider = stringValue(model.model_provider);
  const modelName = stringValue(model.model_name);
  const declaredProvider = stringValue(model.declared_model_provider);
  const declaredModel = stringValue(model.declared_model_name);
  const profileName = stringValue(model.runtime_model_profile_name);
  const declaredChanged = (declaredProvider || declaredModel) && `${declaredProvider} · ${declaredModel}` !== `${provider} · ${modelName}`;
  const toolResults = result.tool_results ?? [];
  const okToolCount = toolResults.filter((tool) => tool.ok).length;

  async function copyOutput() {
    if (!result.output) return;
    await navigator.clipboard?.writeText(result.output);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div className="overflow-hidden border border-slate-200 bg-white text-sm" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2 font-semibold">
          <FlaskConical size={16} /> 테스트 결과
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex h-7 items-center border px-2 text-xs ${
              result.used_real_model ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white"
            }`}
            style={{ borderRadius: 999 }}
          >
            {result.used_real_model ? "실제 모델" : "FakeLLM"}
          </span>
          <button className="button h-8 px-2 text-xs" type="button" disabled={!result.output} onClick={copyOutput}>
            {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "복사됨" : "복사"}
          </button>
        </div>
      </div>
      <div className="grid gap-3 p-3">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          <Meta label="실행 모델" value={`${provider} · ${modelName}`} />
          <Meta label="프로필" value={profileName || "직접 설정"} />
          <Meta label="자료" value={`문서 ${result.prompt_asset_count ?? 0} · 툴 ${result.tool_count ?? 0}`} />
          {declaredChanged ? <Meta label="저장된 모델" value={`${declaredProvider} · ${declaredModel}`} /> : null}
        </div>

        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.75fr)]">
          <section className="min-w-0 overflow-hidden border border-slate-200 bg-white" style={{ borderRadius: 8 }}>
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
              <div className="inline-flex min-w-0 items-center gap-2 font-semibold">
                <FileText size={15} /> 최종 응답
              </div>
              <span className="shrink-0 text-xs text-slate-500">{result.output?.length ?? 0}자</span>
            </div>
            <div className="max-h-[24rem] overflow-auto p-3 leading-6">
              <MarkdownViewer content={result.output || "결과 없음"} />
            </div>
          </section>

          <ToolFlowPanel tools={toolResults} okCount={okToolCount} />
        </div>

        {toolResults.length ? (
          <section className="overflow-hidden border border-slate-200 bg-slate-50" style={{ borderRadius: 8 }}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
              <div>
                <div className="font-semibold">모델에 전달된 툴 근거</div>
                <div className="mt-0.5 text-xs text-slate-500">툴 출력이 답변 생성 전에 추가된 형태입니다.</div>
              </div>
              <span className="text-xs text-slate-500">성공 {okToolCount}/{toolResults.length}</span>
            </div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap px-3 py-2 text-xs leading-5 text-slate-700">
              {toolContextText(toolResults)}
            </pre>
          </section>
        ) : null}

        {result.compiled_prompt_preview ? (
          <details className="border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600" style={{ borderRadius: 8 }}>
            <summary className="cursor-pointer font-semibold text-slate-700">실행 프롬프트 미리보기</summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap border-t border-slate-200 pt-2 leading-5">
              {result.compiled_prompt_preview}
            </pre>
          </details>
        ) : null}
      </div>
    </div>
  );
}

function ToolFlowPanel({ tools, okCount }: { tools: ToolResult[]; okCount: number }) {
  return (
    <section className="min-w-0 overflow-hidden border border-slate-200 bg-slate-50" style={{ borderRadius: 8 }}>
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
        <div className="inline-flex min-w-0 items-center gap-2 font-semibold">
          <Wrench size={15} /> 툴 실행 흐름
        </div>
        <span className="shrink-0 text-xs text-slate-500">
          {tools.length ? `성공 ${okCount}/${tools.length}` : "실행 없음"}
        </span>
      </div>
      <div className="grid max-h-[24rem] gap-2 overflow-auto p-3">
        {tools.length ? (
          tools.map((tool, index) => (
            <div key={`${tool.tool_id ?? tool.tool_name}-${index}`} className="grid gap-2 border border-slate-200 bg-white p-2 text-xs" style={{ borderRadius: 6 }}>
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center border border-slate-200 bg-slate-50 text-[11px]" style={{ borderRadius: 999 }}>
                      {index + 1}
                    </span>
                    <span className="truncate">{tool.tool_name}</span>
                  </div>
                  {tool.tool_type ? <div className="mt-0.5 text-[11px] text-slate-400">{tool.tool_type}</div> : null}
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1 ${tool.ok ? "text-emerald-700" : "text-rose-700"}`}>
                  {tool.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  {tool.ok ? "성공" : "실패"} · {tool.elapsed_ms ?? 0}ms
                </span>
              </div>
              {tool.input != null ? <ToolValue label="입력" value={tool.input} /> : null}
              <ToolValue label={tool.ok ? "결과" : "오류"} value={tool.ok ? toolResultValue(tool) : tool.error || "오류"} tone={tool.ok ? "slate" : "rose"} />
            </div>
          ))
        ) : (
          <div className="border border-dashed border-slate-300 bg-white p-3 text-sm text-slate-500" style={{ borderRadius: 6 }}>
            이번 테스트에서 실행된 툴이 없습니다.
          </div>
        )}
      </div>
    </section>
  );
}

function ToolValue({ label, value, tone = "slate" }: { label: string; value: unknown; tone?: "slate" | "rose" }) {
  return (
    <div className="grid gap-1">
      <div className="text-[11px] font-semibold text-slate-400">{label}</div>
      <pre
        className={`max-h-36 overflow-auto whitespace-pre-wrap border p-2 leading-5 ${
          tone === "rose" ? "border-rose-200 bg-rose-50 text-rose-700" : "border-slate-200 bg-slate-50 text-slate-700"
        }`}
        style={{ borderRadius: 6 }}
      >
        {formatToolValue(value)}
      </pre>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <span className="text-slate-400">{label}</span>
      <span className="max-w-64 truncate font-medium text-slate-700">{value}</span>
    </span>
  );
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}

function toolResultValue(tool: ToolResult) {
  return tool.result ?? tool.output_text ?? "결과 없음";
}

function toolContextText(tools: ToolResult[]) {
  return ["# Tool Results", ...tools.map((tool) => `- ${tool.tool_name}: ${tool.ok ? formatToolValue(toolResultValue(tool)) : `ERROR: ${tool.error || "오류"}`}`)].join("\n");
}

function formatToolValue(value: unknown) {
  if (value == null || value === "") return "결과 없음";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
