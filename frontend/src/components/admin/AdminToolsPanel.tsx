import { ChevronDown, ChevronRight, Code2, ExternalLink, FileCode2, Package, Play, Plus, Save, Trash2, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ToolHistory } from "./ToolHistory";
import { AdminMetric, EmptyState, Field, StatusBadge, statusTone } from "./AdminUi";
import { CodeEditBox } from "./CodeEditBox";
import {
  CompactDetails,
  ContractWarnings,
  InputSchemaEditor,
  PackageResolutionList,
  ReadinessStrip,
  SandboxExecutionGuide,
  TestCaseStatusBadge,
  ToolDevelopmentGuide,
  ToolTypeMatrix,
  ValidationDiagnostics,
} from "./ToolEditorSupport";
import { ToolAiAssistPanel } from "./ToolAiAssistPanel";
import { ToolAiSuggestionDiffModal } from "./ToolAiSuggestionDiffModal";
import type { ToolAiAssistTarget, ToolAiSuggestion } from "./toolAuthoringAssist";
import { TOOL_TEMPLATES, type ToolTemplate } from "./toolTemplates";
import { PaginationControls } from "../PaginationControls";
import type { ToolRuntimeInfo, ToolScriptValidationResult } from "../../api/endpoints";
import type { Tool, ToolExecutionStrategy } from "../../types/domain";

type EditorSection = "template" | "code" | "runtime" | "test";

const EDITOR_SECTIONS: Array<{ id: EditorSection; label: string; description: string }> = [
  { id: "template", label: "템플릿", description: "시작 구조 선택" },
  { id: "code", label: "코드/계약", description: "모델이 보는 입력 계약" },
  { id: "runtime", label: "런타임", description: "실행 위치와 패키지" },
  { id: "test", label: "테스트 케이스", description: "저장/실행 확인" },
];

const DEFAULT_TOOL_DEVELOPMENT_GUIDE = [
  {
    title: "1. 입력 계약 먼저 고정",
    summary: "함수 파라미터명이 모델이 채워야 하는 schema key입니다.",
    items: ["@tool 함수는 하나만 둡니다.", "모든 파라미터에 타입 힌트를 붙입니다.", "schema 필드 description에는 값의 형식과 호출 조건을 짧게 씁니다."],
  },
  {
    title: "2. 실행 환경을 작게 유지",
    summary: "stateless 함수처럼 작성해야 sandbox 전환이 쉽습니다.",
    items: ["파일/네트워크 의존을 피합니다.", "런타임 패키지 카탈로그에 있는 모듈만 import합니다.", "작은 JSON 결과를 반환합니다."],
  },
  {
    title: "3. 테스트 케이스로 검증",
    summary: "정상/빈 값/실패 가능 입력을 저장 전 실행합니다.",
    items: ["payload key와 함수 파라미터명을 맞춥니다.", "실제 사용자 문장으로 input_message를 씁니다.", "실패도 해석 가능한 값으로 반환합니다."],
  },
];

export type ToolTestCaseDraft = {
  id: string;
  name: string;
  inputMessage: string;
  payloadText: string;
  status: "idle" | "running" | "success" | "error";
  resultText: string;
  error: string;
  elapsedMs: number | null;
  executionBackend: string;
  runtimeMetadata: Record<string, unknown>;
};

type Props = {
  tools: Tool[];
  selectedToolId: string | null;
  name: string;
  description: string;
  toolType: string;
  executionStrategy: ToolExecutionStrategy;
  groupName: string;
  packageNames: string[];
  script: string;
  inputSchema: Record<string, unknown>;
  timeout: number;
  status: "active" | "inactive";
  testCases: ToolTestCaseDraft[];
  runtimeInfo?: ToolRuntimeInfo;
  validationResult: ToolScriptValidationResult | null;
  validationPending: boolean;
  aiAssistTarget: ToolAiAssistTarget;
  aiAssistInstruction: string;
  aiAssistOutput: string;
  aiAssistPending: boolean;
  aiAssistSuggestionDraft: ToolAiSuggestion | null;
  onEditorOpenChange?: (open: boolean) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onToolTypeChange: (value: string) => void;
  onExecutionStrategyChange: (value: ToolExecutionStrategy) => void;
  onGroupNameChange: (value: string) => void;
  onPackageNamesChange: (value: string[]) => void;
  onScriptChange: (value: string) => void;
  onInputSchemaChange: (value: Record<string, unknown>) => void;
  onTimeoutChange: (value: number) => void;
  onStatusChange: (value: "active" | "inactive") => void;
  onTestCasesChange: (value: ToolTestCaseDraft[]) => void;
  onAddTestCase: () => void;
  onUpdateTestCase: (id: string, patch: Partial<ToolTestCaseDraft>) => void;
  onDeleteTestCase: (id: string) => void;
  onValidateScript: () => void;
  onAiAssistTargetChange: (value: ToolAiAssistTarget) => void;
  onAiAssistInstructionChange: (value: string) => void;
  onAiAssist: () => void;
  onApplyAiAssist: () => void;
  onConfirmAiAssist: () => void;
  onCancelAiAssist: () => void;
  onSave: () => void;
  onRunTestCase: (id: string) => void;
  onRunAllTests: () => void;
  onDelete: (id?: string | null) => void;
  onToggleStatus: (id: string, status: Tool["status"]) => void;
};

export function AdminToolsPanel({
  tools,
  selectedToolId,
  name,
  description,
  toolType,
  executionStrategy,
  groupName,
  script,
  inputSchema,
  timeout,
  status,
  testCases,
  runtimeInfo,
  validationResult,
  validationPending,
  aiAssistTarget,
  aiAssistInstruction,
  aiAssistOutput,
  aiAssistPending,
  aiAssistSuggestionDraft,
  onEditorOpenChange,
  onSelect,
  onNew,
  onNameChange,
  onDescriptionChange,
  onToolTypeChange,
  onExecutionStrategyChange,
  onGroupNameChange,
  onPackageNamesChange,
  onScriptChange,
  onInputSchemaChange,
  onTimeoutChange,
  onStatusChange,
  onTestCasesChange,
  onAddTestCase,
  onUpdateTestCase,
  onDeleteTestCase,
  onValidateScript,
  onAiAssistTargetChange,
  onAiAssistInstructionChange,
  onAiAssist,
  onApplyAiAssist,
  onConfirmAiAssist,
  onCancelAiAssist,
  onSave,
  onRunTestCase,
  onRunAllTests,
  onDelete,
  onToggleStatus,
}: Props) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorSection, setEditorSection] = useState<EditorSection>("template");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [expandedTestCaseIds, setExpandedTestCaseIds] = useState<Set<string>>(new Set());
  const previousTestCaseCount = useRef(testCases.length);
  const activeCount = tools.filter((tool) => tool.status === "active").length;
  const selectedTool = tools.find((tool) => tool.id === selectedToolId);
  const groupCount = new Set(tools.map((tool) => tool.group_name || "기본")).size;
  const savedTestCaseCount = tools.reduce((sum, tool) => sum + (tool.test_cases_json?.length ?? 0), 0);
  const packageOptions = useMemo(
    () => Array.from(new Set(runtimeInfo?.package_options ?? [])).sort(),
    [runtimeInfo?.package_options],
  );
  const runningTests = testCases.some((testCase) => testCase.status === "running");
  const successCount = testCases.filter((testCase) => testCase.status === "success").length;
  const errorCount = testCases.filter((testCase) => testCase.status === "error").length;
  const testInputPreview = testCases[0]?.inputMessage || previewInputFromPayload(testCases[0]?.payloadText ?? "");
  const requiresAgentContext = executionStrategy === "host_context" || toolType === "rag" || toolType === "grep";
  const validationSchema = schemaFromValidation(validationResult);
  const displaySchema = Object.keys(inputSchema).length ? inputSchema : validationSchema ?? inputSchema;
  const schemaFieldCount = countSchemaFields(displaySchema);
  const schemaDescriptionStats = countSchemaDescriptions(displaySchema);
  const entrypoint = entrypointLabel(validationResult, script);
  const contractWarnings = validationResult?.details.contract_warnings ?? [];
  const packageResolution = validationResult?.details.package_resolution ?? [];
  const readyChecks = [
    { label: "이름과 설명", ok: Boolean(name.trim() && description.trim()) },
    {
      label: "입력 설명",
      ok: schemaDescriptionStats.total === 0 || schemaDescriptionStats.described === schemaDescriptionStats.total,
      help: schemaDescriptionStats.total ? `${schemaDescriptionStats.described}/${schemaDescriptionStats.total}` : "필드 없음",
    },
    { label: "코드 검사", ok: validationResult?.ok === true },
    { label: "테스트 케이스", ok: testCases.length > 0 },
    { label: "Sandbox 준비", ok: validationResult?.ok === true && testCases.length > 0, help: validationResult?.ok === true && testCases.length > 0 ? "전환 기준 충족" : "검증 필요" },
    { label: "저장 대상", ok: Boolean(selectedToolId), help: selectedToolId ? "기존 Tool 수정" : "새 Tool 등록 전" },
  ];
  const guideSections = runtimeInfo?.development_guide?.length ? runtimeInfo.development_guide : DEFAULT_TOOL_DEVELOPMENT_GUIDE;
  const sandboxGuide = runtimeInfo?.sandbox_guide ?? {};
  const normalizedQuery = query.trim().toLowerCase();
  const filteredTools = useMemo(
    () =>
      tools.filter((tool) => {
        if (!normalizedQuery) return true;
        const testCaseTokens = (tool.test_cases_json ?? []).flatMap((testCase) => [testCase.name, testCase.input_message]);
        return [tool.name, tool.description, tool.tool_type === "grep" ? "문서 버전 이력 히스토리 비교" : "", tool.tool_type, tool.execution_strategy, tool.group_name, ...(tool.package_names ?? []), ...testCaseTokens]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      }),
    [normalizedQuery, tools],
  );
  const pageCount = Math.max(1, Math.ceil(filteredTools.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedTools = filteredTools.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [normalizedQuery, pageSize, tools.length]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  useEffect(() => {
    onEditorOpenChange?.(editorOpen);
  }, [editorOpen, onEditorOpenChange]);

  useEffect(() => {
    return () => onEditorOpenChange?.(false);
  }, [onEditorOpenChange]);

  useEffect(() => {
    const previousCount = previousTestCaseCount.current;
    setExpandedTestCaseIds((current) => {
      const validIds = new Set(testCases.map((testCase) => testCase.id));
      const next = new Set([...current].filter((id) => validIds.has(id)));
      if (testCases.length > previousCount && testCases[testCases.length - 1]) {
        next.add(testCases[testCases.length - 1].id);
      } else if (testCases[0] && next.size === 0) {
        next.add(testCases[0].id);
      }
      for (const testCase of testCases) {
        if (testCase.status === "error") next.add(testCase.id);
      }
      return next;
    });
    previousTestCaseCount.current = testCases.length;
  }, [testCases]);

  function openNewEditor() {
    onNew();
    setEditorSection("template");
    setEditorOpen(true);
  }

  function openToolEditor(toolId: string, section: EditorSection = "code") {
    onSelect(toolId);
    setEditorSection(section);
    setEditorOpen(true);
  }

  function applyTemplate(template: ToolTemplate) {
    onNameChange(template.name);
    onDescriptionChange(template.toolDescription);
    onGroupNameChange(template.groupName);
    onPackageNamesChange([]);
    onScriptChange(template.script);
    onInputSchemaChange(template.inputSchema);
    onTimeoutChange(template.timeout);
    onStatusChange("active");
    onTestCasesChange(template.testCases.map((testCase) => draftFromTemplateTestCase(testCase)));
    setEditorSection("code");
  }

  function toggleTestCaseExpanded(caseId: string) {
    setExpandedTestCaseIds((current) => {
      const next = new Set(current);
      if (next.has(caseId)) {
        next.delete(caseId);
      } else {
        next.add(caseId);
      }
      return next;
    });
  }

  return (
    <div className="grid gap-4">
      <section className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-4">
          <AdminMetric density="compact" label="등록 툴" value={tools.length} detail={`${activeCount} active`} />
          <AdminMetric density="compact" label="그룹" value={groupCount} detail="일괄 선택 기준" />
          <AdminMetric density="compact" label="테스트" value={savedTestCaseCount} detail="툴별 저장" />
          <AdminMetric density="compact" label="템플릿" value={TOOL_TEMPLATES.length} detail="schema ready" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="search-field w-full sm:w-96">
            <Code2 className="search-field-icon" size={16} />
            <input
              className="input search-field-input"
              placeholder="툴 이름, 그룹, 테스트 케이스 검색"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <button className="button button-primary h-10 px-4" onClick={openNewEditor}>
            <Plus size={16} /> 새 Tool
          </button>
        </div>

        <PaginationControls
          itemLabel="툴"
          page={currentPage}
          pageSize={pageSize}
          pageSizeOptions={[10, 20, 50]}
          placement="top"
          variant="compact"
          total={filteredTools.length}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />

        <div className="hidden overflow-x-auto border border-slate-200 bg-white md:block" style={{ borderRadius: 8 }}>
          <table className="w-full min-w-[1220px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-normal text-slate-500">
              <tr>
                <th className="px-3 py-2">Tool</th>
                <th className="px-3 py-2">Group</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Strategy</th>
                <th className="px-3 py-2">Version</th>
                <th className="px-3 py-2">Tests</th>
                <th className="px-3 py-2">Timeout</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pagedTools.map((tool) => (
                <tr key={tool.id} className={`border-t border-slate-100 ${selectedToolId === tool.id ? "bg-sky-50/60" : ""}`}>
                  <td className="px-3 py-2">
                    <button className="block max-w-96 truncate text-left font-semibold" onClick={() => openToolEditor(tool.id)}>
                      {tool.name}
                    </button>
                    <div className="max-w-96 truncate text-xs text-slate-500">{tool.tool_type === "grep" ? "문서 버전·이력 비교 · " : ""}{tool.description}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-700">{tool.group_name || "기본"}</div>
                    <div className="max-w-40 truncate text-xs text-slate-400">
                      런타임 카탈로그
                    </div>
                  </td>
                  <td className="px-3 py-2 text-slate-600">{tool.tool_type}</td>
                  <td className="px-3 py-2">
                    <StatusBadge tone={strategyTone(tool.execution_strategy)}>{tool.execution_strategy}</StatusBadge>
                  </td>
                  <td className="px-3 py-2"><ToolHistory tool={tool} /></td>
                  <td className="px-3 py-2">
                    <button className="text-xs font-medium text-slate-700 hover:text-slate-950" onClick={() => openToolEditor(tool.id, "test")}>
                      {tool.test_cases_json?.length ?? 0}개
                    </button>
                  </td>
                  <td className="px-3 py-2">{tool.timeout_seconds}s</td>
                  <td className="px-3 py-2">
                    <StatusBadge tone={statusTone(tool.status)}>{tool.status}</StatusBadge>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <button className="button h-8 text-xs" onClick={() => openToolEditor(tool.id, "code")}>편집</button>
                      <button className="button h-8 text-xs" onClick={() => openToolEditor(tool.id, "test")}>
                        테스트
                      </button>
                      <button className="button h-8 text-xs" disabled={tool.status === "deleted"} onClick={() => onToggleStatus(tool.id, tool.status)}>
                        {tool.status === "active" ? "비활성화" : "활성화"}
                      </button>
                      <button className="button h-8 px-2" title="툴 삭제" aria-label="툴 삭제" onClick={() => onDelete(tool.id)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid gap-2 md:hidden">
          {pagedTools.map((tool) => (
            <div key={tool.id} className="border border-slate-200 bg-white p-3 text-sm" style={{ borderRadius: 8 }}>
              <div className="flex items-start justify-between gap-3">
                <button className="min-w-0 text-left" onClick={() => openToolEditor(tool.id)}>
                  <div className="truncate font-semibold">{tool.name}</div>
                  <div className="truncate text-xs text-slate-500">{tool.tool_type === "grep" ? "문서 버전·이력 비교 · " : ""}{tool.description}</div>
                </button>
                <StatusBadge tone={statusTone(tool.status)}>{tool.status}</StatusBadge>
              </div>
              <div className="mt-2 text-xs text-slate-500">
                {tool.group_name || "기본"} · {tool.tool_type} · {tool.execution_strategy} · <ToolHistory tool={tool} /> · 테스트 {tool.test_cases_json?.length ?? 0}개 · {tool.timeout_seconds}s
              </div>
              <div className="mt-3 flex flex-wrap gap-1">
                <button className="button h-8 text-xs" onClick={() => openToolEditor(tool.id, "code")}>편집</button>
                <button className="button h-8 text-xs" onClick={() => openToolEditor(tool.id, "test")}>테스트</button>
                <button className="button h-8 text-xs" onClick={() => onToggleStatus(tool.id, tool.status)}>
                  {tool.status === "active" ? "비활성화" : "활성화"}
                </button>
              </div>
            </div>
          ))}
        </div>
        <PaginationControls
          itemLabel="툴"
          page={currentPage}
          pageSize={pageSize}
          pageSizeOptions={[10, 20, 50]}
          placement="bottom"
          total={filteredTools.length}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
        {!filteredTools.length ? (
          <EmptyState
            title={tools.length ? "검색 결과가 없습니다" : "등록된 툴이 없습니다"}
            description={tools.length ? "검색어를 줄이거나 새 Tool을 등록하세요." : "새 Tool 버튼에서 템플릿을 적용해 등록할 수 있습니다."}
          />
        ) : null}
      </section>

      {editorOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-3">
          <button className="absolute inset-0 cursor-default bg-slate-950/25" aria-label="Tool 편집 닫기" onClick={() => setEditorOpen(false)} />
          <section
            className="relative flex max-h-[calc(100vh-1rem)] w-[min(96rem,calc(100vw-1rem))] max-w-full flex-col overflow-hidden border border-slate-200 bg-white shadow-xl sm:max-h-[calc(100vh-1.5rem)] sm:w-[min(96rem,calc(100vw-1.5rem))]"
            style={{ borderRadius: 8 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="tool-editor-title"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <h3 id="tool-editor-title" className="truncate text-lg font-semibold text-slate-950">{selectedToolId ? "Tool 편집" : "Tool 등록"}</h3>
                <p className="mt-0.5 text-sm text-slate-500">계약, 런타임, 테스트 케이스를 한 번에 저장합니다.</p>
              </div>
              <button className="button h-8 px-2" aria-label="Tool 편집 닫기" onClick={() => setEditorOpen(false)}>
                <X size={15} />
              </button>
            </div>

            <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5">
              <div className="grid grid-cols-2 gap-1.5 md:grid-cols-4">
                {EDITOR_SECTIONS.map((section) => (
                  <button
                    key={section.id}
                    className={`min-w-0 border px-2 py-1.5 text-left transition-colors ${
                      editorSection === section.id
                        ? "border-slate-950 bg-slate-950 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
                    }`}
                    style={{ borderRadius: 8 }}
                    type="button"
                    onClick={() => setEditorSection(section.id)}
                  >
                    <span className="block truncate text-sm font-semibold leading-5">{section.label}</span>
                    <span className={`hidden truncate text-xs leading-4 sm:block ${editorSection === section.id ? "text-slate-300" : "text-slate-500"}`}>
                      {section.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3">
              <div className="grid min-w-0 max-w-full gap-3 overflow-x-hidden">
                {editorSection === "template" ? (
                  <section className="grid gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <FileCode2 size={16} /> LangChain Tool 템플릿
                      </div>
                      <a
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
                        href="https://docs.langchain.com/oss/python/langchain/tools"
                        target="_blank"
                        rel="noreferrer"
                      >
                        문서 기준 <ExternalLink size={12} />
                      </a>
                    </div>
                    <p className="text-xs text-slate-500">
                      Python 함수 시그니처와 input schema가 모델이 넘길 입력 계약입니다.
                    </p>
                    <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                      {TOOL_TEMPLATES.map((template) => (
                        <button
                          key={template.id}
                          className="min-h-20 border border-slate-200 bg-white p-3 text-left transition-colors hover:border-slate-400 hover:bg-slate-50"
                          style={{ borderRadius: 8 }}
                          onClick={() => applyTemplate(template)}
                        >
                          <span className="block font-semibold text-slate-950">{template.label}</span>
                          <span className="mt-1 block text-xs leading-5 text-slate-500">{template.description}</span>
                          <span className="mt-2 block truncate text-xs text-slate-400">{template.outputContract}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                {editorSection === "code" ? (
                  <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_15rem]">
                    <section className="grid min-w-0 content-start gap-2">
                      <div className="border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs" style={{ borderRadius: 8 }}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-950">모델 계약</span>
                          <span className="border border-slate-200 bg-white px-2 py-0.5 text-slate-700" style={{ borderRadius: 999 }}>{entrypoint}</span>
                          <span className="border border-slate-200 bg-white px-2 py-0.5 text-slate-600" style={{ borderRadius: 999 }}>{toolType}</span>
                          <span className="border border-slate-200 bg-white px-2 py-0.5 text-slate-600" style={{ borderRadius: 999 }}>{executionStrategy}</span>
                          <span className="border border-slate-200 bg-white px-2 py-0.5 text-slate-600" style={{ borderRadius: 999 }}>입력 {schemaFieldCount}개</span>
                          <span className="border border-slate-200 bg-white px-2 py-0.5 text-slate-600" style={{ borderRadius: 999 }}>{timeout}s</span>
                          <span className="border border-slate-200 bg-white px-2 py-0.5 text-slate-600" style={{ borderRadius: 999 }}>테스트 {testCases.length}개</span>
                        </div>
                        <details className="mt-1">
                          <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-900">계약 JSON 보기</summary>
                          <pre className="mt-1 max-h-24 overflow-auto border border-slate-200 bg-white p-2 leading-5 text-slate-700" style={{ borderRadius: 6 }}>
                            {formatJson({ name: name || "tool_name", description, parameters: displaySchema })}
                          </pre>
                        </details>
                      </div>
                      <ReadinessStrip checks={readyChecks} />
                      <div className="grid gap-2 lg:grid-cols-[minmax(12rem,0.8fr)_minmax(18rem,1.2fr)]">
                        <Field label="이름">
                          <input className="input h-8" value={name} onChange={(event) => onNameChange(event.target.value)} />
                        </Field>
                        <Field label="설명">
                          <input className="input h-8" value={description} onChange={(event) => onDescriptionChange(event.target.value)} />
                        </Field>
                      </div>
                      <div className="min-h-0">
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                          <span className="label">Python script · 입력 스키마 · Pyright/Pylance 검사</span>
                          <div className="flex flex-wrap gap-1.5">
                            <button className="button h-8 px-2 text-xs" disabled={!script.trim() || aiAssistPending} onClick={onAiAssist}>
                              <Wand2 size={13} /> {aiAssistPending ? "AI 검토 중" : aiAssistTarget === "schema" ? "스키마 수정안" : "코드 수정안"}
                            </button>
                            <button className="button h-8 px-2 text-xs" disabled={!script.trim() || validationPending} onClick={onValidateScript}>
                              <Code2 size={13} /> {validationPending ? "검사 중" : "코드 검사"}
                            </button>
                          </div>
                        </div>
                        <div className="grid min-w-0 gap-2 xl:grid-cols-[minmax(0,1fr)_minmax(19rem,24rem)]">
                          <CodeEditBox
                            ariaLabel="Python script"
                            languageLabel="Python"
                            minHeightClass="min-h-[34rem] lg:min-h-[calc(100vh-24rem)] xl:min-h-[calc(100vh-22rem)]"
                            value={script}
                            onChange={onScriptChange}
                          />
                          <div className="min-w-0 xl:max-h-[calc(100vh-22rem)] xl:overflow-y-auto xl:pr-1">
                            <InputSchemaEditor schema={displaySchema} suggestedSchema={validationSchema} onChange={onInputSchemaChange} />
                          </div>
                        </div>
                        {validationResult ? (
                          <ValidationDiagnostics result={validationResult} />
                        ) : null}
                      </div>
                    </section>

                    <aside className="grid min-w-0 content-start gap-2 border-t border-slate-200 pt-3 lg:border-l lg:border-t-0 lg:pl-3 lg:pt-0">
                      <ToolAiAssistPanel
                        target={aiAssistTarget}
                        instruction={aiAssistInstruction}
                        script={script}
                        output={aiAssistOutput}
                        pending={aiAssistPending}
                        onTargetChange={onAiAssistTargetChange}
                        onInstructionChange={onAiAssistInstructionChange}
                        onRequest={onAiAssist}
                        onApply={onApplyAiAssist}
                      />
                      <CompactDetails title="호출 방식" summary="schema args는 Agent loop 기준" defaultOpen>
                        <div className="grid gap-2 text-xs text-slate-600">
                          <div className="border border-emerald-200 bg-emerald-50 p-2 text-emerald-800" style={{ borderRadius: 6 }}>
                            <span className="font-semibold">Agent loop:</span> LangChain create_agent가 입력 스키마를 보고 named args를 채웁니다.
                          </div>
                          <div className="border border-amber-200 bg-amber-50 p-2 text-amber-800" style={{ borderRadius: 6 }}>
                            <span className="font-semibold">Legacy:</span> 기본 payload와 간단 추론만 사용하므로 다중 파라미터 Tool은 제한적입니다.
                          </div>
                        </div>
                      </CompactDetails>
                      <ToolDevelopmentGuide sections={guideSections} />
                      <CompactDetails title="계약 경고" summary={`${contractWarnings.length}개`}>
                        <ContractWarnings warnings={contractWarnings} />
                      </CompactDetails>
                    </aside>
                  </div>
                ) : null}

                {editorSection === "runtime" ? (
                  <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_18rem]">
                    <section className="grid min-w-0 content-start gap-3">
                      <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="font-semibold leading-5 text-slate-950">실행 위치와 정책</h4>
                            <p className="mt-0.5 text-xs text-slate-500">Tool 타입이 실제 실행 위치와 필요한 context를 결정합니다.</p>
                          </div>
                          <StatusBadge tone={strategyTone(executionStrategy)}>{executionStrategy}</StatusBadge>
                        </div>
                        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
                          <Field label="Tool 타입">
                            <select className="input h-9" value={toolType} onChange={(event) => onToolTypeChange(event.target.value)}>
                              <option value="python">python</option>
                              <option value="rag">rag</option>
                              <option value="grep">grep</option>
                            </select>
                          </Field>
                          <Field label="실행 전략">
                            <select
                              className="input h-9"
                              value={executionStrategy}
                              disabled={toolType === "rag" || toolType === "grep"}
                              onChange={(event) => onExecutionStrategyChange(event.target.value as ToolExecutionStrategy)}
                            >
                              <option value="sandbox">sandbox</option>
                              <option value="host_context">host_context</option>
                              <option value="hybrid">hybrid</option>
                            </select>
                          </Field>
                          <Field label="Tool 그룹">
                            <input className="input h-9" value={groupName} placeholder="예: Gmail, 문서 검색" onChange={(event) => onGroupNameChange(event.target.value)} />
                          </Field>
                          <Field label="상태">
                            <select className="input h-9" value={status} onChange={(event) => onStatusChange(event.target.value as "active" | "inactive")}>
                              <option value="active">active</option>
                              <option value="inactive">inactive</option>
                            </select>
                          </Field>
                          <Field label="Timeout seconds">
                            <input className="input h-9" type="number" min={1} max={10} value={timeout} onChange={(event) => onTimeoutChange(Number(event.target.value))} />
                          </Field>
                        </div>
                        {toolType === "rag" || toolType === "grep" ? (
                          <div className="mt-3 border border-sky-200 bg-sky-50 px-3 py-2 text-xs leading-5 text-sky-800" style={{ borderRadius: 6 }}>
                            RAG/Grep은 Agent 버전의 문서 context가 필요하므로 host_context 실행으로 고정됩니다.
                          </div>
                        ) : null}
                      </section>

                      <ToolTypeMatrix options={runtimeInfo?.tool_type_options ?? []} />

                      <section className="border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h4 className="font-semibold leading-5 text-slate-950">런타임 패키지 카탈로그</h4>
                            <p className="mt-0.5 text-xs text-slate-500">목록의 패키지는 별도 선택 없이 import할 수 있습니다.</p>
                          </div>
                          <span className="text-xs text-slate-500">{packageOptions.length}개 사용 가능</span>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-1.5 md:grid-cols-4 xl:grid-cols-6">
                          {packageOptions.map((item) => (
                            <span
                              key={item}
                              className="min-w-0 truncate border border-slate-200 bg-slate-50 px-2 py-1 text-left text-xs text-slate-600"
                              style={{ borderRadius: 6 }}
                              title={item}
                            >
                              {item}
                            </span>
                          ))}
                        </div>
                        <div className="mt-3">
                          <PackageResolutionList rows={packageResolution} />
                        </div>
                      </section>
                    </section>

                    <aside className="grid min-w-0 content-start gap-2">
                      <SandboxExecutionGuide guide={sandboxGuide} />
                      <CompactDetails title="기본 허용" summary={runtimeInfo?.packages.length ? runtimeInfo.packages.join(", ") : "decorator/typing"} icon={<Package size={15} />}>
                        <div className="grid gap-2 text-xs text-slate-600">
                          <div>LangChain decorator와 typing은 기본 허용됩니다. 그 외 import는 런타임 패키지 카탈로그 기준으로 검사합니다.</div>
                          <div className="flex max-h-24 flex-wrap gap-1 overflow-auto">
                            {(runtimeInfo?.builtins ?? []).map((item) => (
                              <span key={item} className="border border-slate-200 bg-white px-1.5 py-0.5" style={{ borderRadius: 999 }}>
                                {item}
                              </span>
                            ))}
                          </div>
                        </div>
                      </CompactDetails>
                      <CompactDetails title="제약 조건" summary="저장 전 확인">
                        <div className="font-medium text-slate-700">패키지 선택 없음: 카탈로그 항목은 모두 사용 가능</div>
                        <div className="mt-1 grid gap-1 text-xs text-slate-500">
                          {(runtimeInfo?.constraints ?? ["@tool 함수 또는 legacy run(payload)를 정의하고 JSON 직렬화 가능한 값을 반환하세요."]).map((item) => (
                            <div key={item}>- {item}</div>
                          ))}
                        </div>
                      </CompactDetails>
                    </aside>
                  </div>
                ) : null}

                {editorSection === "test" ? (
                  <div className="grid min-w-0 max-w-full gap-3 overflow-x-hidden 2xl:grid-cols-[minmax(0,1fr)_16rem]">
                    <section className="grid min-w-0 gap-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 bg-white px-4 py-3" style={{ borderRadius: 8 }}>
                        <div className="min-w-0">
                          <h4 className="font-semibold leading-5 text-slate-950">테스트 케이스</h4>
                          <p className="mt-0.5 truncate text-xs text-slate-500">
                            {testCases.length}개 저장 · 성공 {successCount} · 실패 {errorCount}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button className="button h-8 text-xs" disabled={runningTests} onClick={onAddTestCase}>
                            <Plus size={14} /> 케이스 추가
                          </button>
                          <button className="button button-primary h-8 text-xs" disabled={!selectedToolId || !testCases.length || runningTests || requiresAgentContext} onClick={onRunAllTests}>
                            <Play size={14} /> 전체 실행
                          </button>
                        </div>
                      </div>
                      {requiresAgentContext ? (
                        <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" style={{ borderRadius: 8 }}>
                          RAG/Grep Tool은 Agent 버전의 문서 컨텍스트가 필요합니다. 단독 실행 대신 Agent 문서 탭의 RAG 조회 또는 Grep 조회 테스트에서 확인하세요.
                        </div>
                      ) : null}
                      {testCases.length ? (
                        <div className="grid max-h-[34rem] min-w-0 max-w-full gap-2 overflow-y-auto overflow-x-hidden pr-1">
                          {testCases.map((testCase, index) => {
                            const expanded = expandedTestCaseIds.has(testCase.id);
                            const inputPreview = testCase.inputMessage || previewInputFromPayload(testCase.payloadText) || "payload에서 자동 추출";
                            return (
                              <section key={testCase.id} className="min-w-0 max-w-full overflow-hidden border border-slate-200 bg-white shadow-sm shadow-slate-100/70" style={{ borderRadius: 8 }}>
                                <div className="grid gap-2 px-3 py-2.5 xl:grid-cols-[auto_auto_minmax(0,1fr)_auto] xl:items-center">
                                  <button
                                    className="button h-9 w-9 px-0"
                                    type="button"
                                    aria-expanded={expanded}
                                    aria-label={expanded ? "테스트 케이스 접기" : "테스트 케이스 펼치기"}
                                    onClick={() => toggleTestCaseExpanded(testCase.id)}
                                  >
                                    {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                  </button>
                                  <span className="inline-flex h-7 min-w-7 items-center justify-center border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600" style={{ borderRadius: 999 }}>
                                    {index + 1}
                                  </span>
                                  <div className="min-w-0">
                                    <input
                                      className="input h-9 w-full border-slate-300 bg-white font-medium text-slate-900"
                                      value={testCase.name}
                                      disabled={runningTests}
                                      placeholder="테스트 케이스 이름"
                                      onChange={(event) => onUpdateTestCase(testCase.id, { name: event.target.value })}
                                    />
                                    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-slate-500">
                                      <span className="font-medium text-slate-400">input</span>
                                      <span className="max-w-full truncate text-slate-600">{inputPreview}</span>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1 xl:justify-end">
                                    <TestCaseStatusBadge status={testCase.status} />
                                    <button className="button h-8 text-xs" disabled={!selectedToolId || runningTests || requiresAgentContext} onClick={() => onRunTestCase(testCase.id)}>
                                      <Play size={13} /> 실행
                                    </button>
                                    <button className="button h-8 px-2" title="케이스 삭제" aria-label="케이스 삭제" disabled={runningTests} onClick={() => onDeleteTestCase(testCase.id)}>
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                </div>
                                {expanded ? (
                                  <div className="grid min-w-0 gap-3 border-t border-slate-100 bg-slate-50 px-3 py-3">
                                    <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)]">
                                      <label className="grid min-w-0 content-start gap-1.5 rounded border border-slate-200 bg-white p-3">
                                        <span className="flex items-center justify-between gap-2">
                                          <span className="text-xs font-semibold uppercase tracking-normal text-slate-500">Input message</span>
                                          <span className="text-xs text-slate-400">사용자 발화</span>
                                        </span>
                                        <textarea
                                          className="input min-h-28 min-w-0 resize-y border-slate-200 bg-slate-50/60 text-sm leading-6"
                                          value={testCase.inputMessage}
                                          disabled={runningTests}
                                          placeholder="비워두면 payload에서 자동 추출"
                                          onChange={(event) => onUpdateTestCase(testCase.id, { inputMessage: event.target.value })}
                                        />
                                      </label>
                                      <div className="grid min-w-0 content-start gap-1.5 rounded border border-slate-200 bg-white p-3">
                                        <span className="flex items-center justify-between gap-2">
                                          <span className="text-xs font-semibold uppercase tracking-normal text-slate-500">Payload JSON</span>
                                          <span className="text-xs text-slate-400">툴 인자</span>
                                        </span>
                                        <CodeEditBox
                                          ariaLabel="Payload JSON"
                                          languageLabel="JSON"
                                          minHeightClass="min-h-28"
                                          value={testCase.payloadText}
                                          disabled={runningTests}
                                          onChange={(payloadText) => onUpdateTestCase(testCase.id, { payloadText })}
                                        />
                                      </div>
                                    </div>
                                    {testCase.resultText || testCase.error ? (
                                      <div className="grid gap-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                                          <span className="flex flex-wrap items-center gap-1.5">
                                            <span>결과 {testCase.elapsedMs !== null ? `· ${testCase.elapsedMs}ms` : ""}</span>
                                            {testCase.executionBackend ? (
                                              <span className="border border-slate-200 bg-white px-1.5 py-0.5 font-medium text-slate-600" style={{ borderRadius: 999 }}>
                                                {testCase.executionBackend}
                                              </span>
                                            ) : null}
                                            {runtimeImageLabel(testCase.runtimeMetadata) ? (
                                              <span className="border border-slate-200 bg-white px-1.5 py-0.5 font-medium text-slate-600" style={{ borderRadius: 999 }}>
                                                {runtimeImageLabel(testCase.runtimeMetadata)}
                                              </span>
                                            ) : null}
                                          </span>
                                          {testCase.error ? <span className="font-medium text-rose-600">{testCase.error}</span> : null}
                                        </div>
                                        <pre className="max-h-44 max-w-full overflow-auto whitespace-pre-wrap break-words border border-slate-200 bg-white p-2 text-xs" style={{ borderRadius: 6 }}>
                                          {testCase.resultText || testCase.error}
                                        </pre>
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}
                              </section>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-500" style={{ borderRadius: 8 }}>
                          등록된 테스트 케이스가 없습니다. 케이스 추가를 눌러 payload를 등록하세요.
                        </div>
                      )}
                    </section>

                    <aside className="grid min-w-0 content-start gap-2 overflow-hidden">
                      <section className="border border-slate-200 bg-white p-3 text-sm" style={{ borderRadius: 8 }}>
                        <div className="font-semibold text-slate-950">테스트 요약</div>
                        <div className="mt-2 border border-slate-200 bg-slate-50 p-2 text-xs text-slate-500" style={{ borderRadius: 6 }}>
                          첫 input_message: <span className="font-medium text-slate-700">{testInputPreview || "payload에서 자동 추출"}</span>
                        </div>
                        <div className="mt-2 grid gap-1.5 text-xs text-slate-600">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">케이스</span>
                            <span className="font-medium text-slate-800">{testCases.length}개 저장 대상</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">성공/실패</span>
                            <span className="font-medium text-slate-800">{successCount} / {errorCount}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">툴</span>
                            <span className="truncate font-medium text-slate-800">{(selectedTool?.name ?? name) || "저장된 툴 없음"}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">엔트리</span>
                            <span className="font-medium text-slate-800">{entrypoint}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">전략</span>
                            <span className="truncate font-medium text-slate-800">{executionStrategy}</span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-400">Timeout</span>
                            <span className="font-medium text-slate-800">{timeout}s</span>
                          </div>
                        </div>
                      </section>
                      <SandboxExecutionGuide guide={sandboxGuide} />
                      <CompactDetails title="입력 스키마" summary={`${schemaFieldCount} fields`}>
                        <pre className="max-h-40 overflow-auto text-xs leading-5 text-slate-700">
                          {formatJson(displaySchema)}
                        </pre>
                      </CompactDetails>
                    </aside>
                  </div>
                ) : null}
              </div>
            </div>

            {aiAssistSuggestionDraft ? (
              <ToolAiSuggestionDiffModal
                target={aiAssistTarget}
                currentValue={aiAssistTarget === "schema" ? formatJson(displaySchema) : script}
                suggestedValue={
                  aiAssistTarget === "schema"
                    ? formatJson(aiAssistSuggestionDraft.inputSchema ?? {})
                    : aiAssistSuggestionDraft.scriptCode ?? ""
                }
                onClose={onCancelAiAssist}
                onConfirm={onConfirmAiAssist}
              />
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 p-3">
              <button className="button" disabled={!selectedToolId} onClick={() => onDelete(selectedToolId)}>
                <Trash2 size={16} /> 삭제
              </button>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="text-xs text-slate-500">테스트 케이스 {testCases.length}개 함께 저장</span>
                <button className="button" onClick={() => setEditorOpen(false)}>
                  닫기
                </button>
                <button className="button button-primary" onClick={onSave}>
                  <Save size={16} /> 저장
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
function formatJson(value: Record<string, unknown>) {
  return JSON.stringify(value, null, 2);
}
function runtimeImageLabel(metadata: Record<string, unknown>) {
  const image = metadata.image;
  return typeof image === "string" ? image : "";
}
function strategyTone(strategy: ToolExecutionStrategy) {
  if (strategy === "host_context") return "sky";
  if (strategy === "hybrid") return "amber";
  return "slate";
}
function draftFromTemplateTestCase(testCase: ToolTemplate["testCases"][number]): ToolTestCaseDraft {
  return {
    id: testCase.id,
    name: testCase.name,
    inputMessage: testCase.inputMessage,
    payloadText: formatJson(testCase.payload),
    status: "idle",
    resultText: "",
    error: "",
    elapsedMs: null,
    executionBackend: "",
    runtimeMetadata: {},
  };
}
function entrypointLabel(result: ToolScriptValidationResult | null, script: string) {
  if (typeof result?.details.entrypoint === "string") return result.details.entrypoint;
  if (script.includes("@tool")) return "@tool function";
  return "run(payload)";
}
function schemaFromValidation(result: ToolScriptValidationResult | null) {
  const schema = result?.details.derived_schema;
  if (schema && typeof schema === "object" && !Array.isArray(schema)) return schema;
  const inputSchemaJson = result?.details.input_schema_json;
  if (inputSchemaJson && typeof inputSchemaJson === "object" && !Array.isArray(inputSchemaJson)) {
    return inputSchemaJson as Record<string, unknown>;
  }
  return null;
}
function countSchemaFields(schema: Record<string, unknown>) {
  const properties = schema.properties;
  if (properties && typeof properties === "object" && !Array.isArray(properties)) {
    return Object.keys(properties).length;
  }
  return Object.keys(schema).length;
}
function countSchemaDescriptions(schema: Record<string, unknown>) {
  const properties = schema.properties;
  const entries = properties && typeof properties === "object" && !Array.isArray(properties)
    ? Object.values(properties as Record<string, unknown>)
    : Object.values(schema);
  return {
    total: entries.length,
    described: entries.filter((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
      const description = (entry as Record<string, unknown>).description;
      return typeof description === "string" && Boolean(description.trim());
    }).length,
  };
}
function previewInputFromPayload(value: string) {
  try {
    const parsed = JSON.parse(value || "{}") as Record<string, unknown>;
    for (const key of ["input", "input_message", "text", "query", "expression", "items", "rows"]) {
      if (typeof parsed[key] === "string") return parsed[key] as string;
    }
  } catch {
    return "";
  }
  return "";
}
