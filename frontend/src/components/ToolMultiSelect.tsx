import { Check, Search, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { HelpGuideIcon } from "./ContextHelp";
import { PaginationControls } from "./PaginationControls";
import type { ToolSummary } from "../types/domain";

type ToolFilter = "all" | "selected" | "available";

type Props = {
  label: string;
  tools: ToolSummary[];
  selectedToolIds: string[];
  requiredToolIds?: string[];
  defaultPageSize?: number;
  compact?: boolean;
  disabled?: boolean;
  helpGuideKey?: string;
  onChange: (toolIds: string[]) => void;
};

const TOOL_PAGE_SIZE_OPTIONS = [4, 8, 12, 20, 50];

export function ToolMultiSelect({
  label,
  tools,
  selectedToolIds,
  requiredToolIds = [],
  defaultPageSize = 4,
  compact = false,
  disabled = false,
  helpGuideKey,
  onChange,
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ToolFilter>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const pageSizeOptions = useMemo(
    () => Array.from(new Set([...TOOL_PAGE_SIZE_OPTIONS, defaultPageSize])).sort((a, b) => a - b),
    [defaultPageSize],
  );
  const selectedKey = selectedToolIds.join(",");
  const selectedSet = useMemo(() => new Set(selectedToolIds), [selectedToolIds]);
  const requiredSet = useMemo(() => new Set(requiredToolIds), [requiredToolIds]);
  const selectedTools = selectedToolIds
    .map((toolId) => tools.find((tool) => tool.id === toolId))
    .filter((tool): tool is ToolSummary => Boolean(tool));
  const toolGroups = useMemo(() => {
    const groups = new Map<string, ToolSummary[]>();
    tools.forEach((tool) => {
      const groupName = tool.group_name || "기본";
      groups.set(groupName, [...(groups.get(groupName) ?? []), tool]);
    });
    return [...groups.entries()]
      .map(([name, groupTools]) => ({ name, tools: groupTools }))
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [tools]);
  const filteredTools = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return tools.filter((tool) => {
      if (filter === "selected" && !selectedSet.has(tool.id)) return false;
      if (filter === "available" && selectedSet.has(tool.id)) return false;
      if (!keyword) return true;
      return [tool.name, tool.description, tool.tool_type === "grep" ? "문서 버전 이력 히스토리 비교 과거 원문 history version" : "", tool.tool_type, tool.group_name, ...(tool.package_names ?? [])]
        .join(" ")
        .toLowerCase()
        .includes(keyword);
    });
  }, [filter, query, selectedSet, tools]);
  const pageCount = Math.max(1, Math.ceil(filteredTools.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedTools = filteredTools.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [filter, pageSize, query, selectedKey, tools.length]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  function toggleTool(toolId: string) {
    if (disabled) return;
    if (selectedSet.has(toolId)) {
      if (requiredSet.has(toolId)) return;
      onChange(selectedToolIds.filter((item) => item !== toolId));
      return;
    }
    onChange([...selectedToolIds, toolId]);
  }

  function removeTool(toolId: string) {
    if (disabled) return;
    if (requiredSet.has(toolId)) return;
    onChange(selectedToolIds.filter((item) => item !== toolId));
  }

  function toggleGroup(groupTools: ToolSummary[]) {
    if (disabled) return;
    const groupIds = groupTools.map((tool) => tool.id);
    const allSelected = groupIds.every((toolId) => selectedSet.has(toolId));
    if (allSelected) {
      onChange(selectedToolIds.filter((toolId) => !groupIds.includes(toolId) || requiredSet.has(toolId)));
      return;
    }
    const next = [...selectedToolIds];
    groupIds.forEach((toolId) => {
      if (!next.includes(toolId)) next.push(toolId);
    });
    onChange(next);
  }

  return (
    <div className={`grid min-w-0 ${compact ? "gap-2" : "gap-3"}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="label inline-flex items-center gap-1.5">
          {label}
          {helpGuideKey ? <HelpGuideIcon guideKey={helpGuideKey} /> : null}
        </span>
        <span className="text-xs font-medium text-slate-500">
          선택 {selectedToolIds.length}개 · 전체 {tools.length}개
        </span>
      </div>
      <div className={`min-w-0 border border-slate-300 bg-white ${compact ? "p-2.5" : "p-3"} ${disabled ? "opacity-70" : ""}`} style={{ borderRadius: 8 }}>
        <div className={`flex min-w-0 flex-wrap items-start gap-1.5 overflow-auto border-b border-slate-200 ${compact ? "max-h-20 min-h-8 pb-2" : "max-h-28 min-h-10 pb-3"}`}>
          {selectedTools.length ? (
            selectedTools.map((tool) => {
              const isRequired = requiredSet.has(tool.id);
              return (
                <span
                  key={tool.id}
                  className="inline-flex max-w-full items-center gap-1.5 border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700"
                  style={{ borderRadius: 999 }}
                >
                  <Wrench size={12} />
                  <span className="truncate">{tool.name}</span>
                  {isRequired ? <span className="shrink-0 text-[11px] text-slate-500">필수</span> : null}
                  {!isRequired ? (
                    <button
                      type="button"
                      className="inline-flex h-4 w-4 items-center justify-center text-slate-500 hover:text-slate-900 disabled:cursor-not-allowed"
                      title={`${tool.name} 연결 해제`}
                      aria-label={`${tool.name} 연결 해제`}
                      disabled={disabled}
                      onClick={() => removeTool(tool.id)}
                    >
                      <X size={12} />
                    </button>
                  ) : null}
                </span>
              );
            })
          ) : (
            <span className="px-1 text-xs text-slate-400">연결된 툴 없음</span>
          )}
        </div>

        <div className={`${compact ? "mt-2" : "mt-3"} flex flex-wrap items-center gap-2`}>
          <div className="search-field min-w-0 flex-1 basis-60">
            <Search className="search-field-icon" size={15} />
            <input
              className="input search-field-input-sm h-9"
              value={query}
              disabled={disabled}
              placeholder="툴 이름, 설명, 타입 검색"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="inline-flex h-9 shrink-0 border border-slate-200 bg-slate-50 p-1" style={{ borderRadius: 8 }}>
            <FilterButton active={filter === "all"} disabled={disabled} label="전체" onClick={() => setFilter("all")} />
            <FilterButton active={filter === "selected"} disabled={disabled} label="연결" onClick={() => setFilter("selected")} />
            <FilterButton active={filter === "available"} disabled={disabled} label="미연결" onClick={() => setFilter("available")} />
          </div>
        </div>

        {toolGroups.length > 1 ? (
          <div className={`${compact ? "mt-2" : "mt-3"} grid gap-1.5`}>
            <div className="text-xs font-semibold text-slate-600">툴 그룹</div>
            <div className="flex flex-wrap gap-1.5">
              {toolGroups.map((group) => {
                const selectedCount = group.tools.filter((tool) => selectedSet.has(tool.id)).length;
                const allSelected = selectedCount === group.tools.length;
                return (
                  <button
                    key={group.name}
                    type="button"
                    disabled={disabled}
                    className={`inline-flex items-center gap-1.5 border px-2 py-1 text-xs font-medium ${
                      allSelected ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
                    }`}
                    style={{ borderRadius: 999 }}
                    onClick={() => toggleGroup(group.tools)}
                  >
                    <Wrench size={12} />
                    <span>{group.name}</span>
                    <span className={allSelected ? "text-slate-300" : "text-slate-400"}>
                      {selectedCount}/{group.tools.length}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className={`${compact ? "mt-2" : "mt-3"} overflow-hidden border border-slate-200 bg-white`} style={{ borderRadius: 8 }}>
          {pagedTools.map((tool) => {
            const isSelected = selectedSet.has(tool.id);
            const isRequired = requiredSet.has(tool.id);
            return (
              <button
                key={tool.id}
                type="button"
                aria-pressed={isSelected}
                className={`grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] border-b border-slate-100 text-left text-sm transition-colors last:border-b-0 sm:grid-cols-[auto_minmax(0,1fr)_auto] ${
                  compact ? "gap-2 px-2.5 py-2" : "gap-3 px-3 py-3"
                } ${
                  isSelected ? "bg-slate-50 ring-1 ring-inset ring-slate-900" : "bg-white hover:bg-slate-50"
                } ${isRequired ? "cursor-default" : ""}`}
                disabled={disabled}
                onClick={() => toggleTool(tool.id)}
              >
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border ${
                    isSelected ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-white"
                  }`}
                  style={{ borderRadius: 4 }}
                >
                  {isSelected ? <Check size={13} /> : null}
                </span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{tool.name}</span>
                    {isRequired ? (
                      <span className="border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700" style={{ borderRadius: 999 }}>
                        필수
                      </span>
                    ) : null}
                  </span>
                  <span className={`${compact ? "mt-0.5 leading-4" : "mt-1 leading-5"} block whitespace-normal break-words text-xs text-slate-600`}>
                    {isRequired ? requiredToolDescription(tool) : tool.description || "설명 없음"}
                  </span>
                  <span className={`${compact ? "mt-1.5" : "mt-2"} flex flex-wrap gap-1.5`}>
                    {tool.tool_type === "grep" && <ToolMeta label="문서 버전·이력" />}
                    <ToolMeta label={tool.group_name || "기본"} />
                    <ToolMeta label={`v${tool.version_number}`} />
                    <ToolMeta label={tool.tool_type} />
                    <ToolMeta label={`${tool.timeout_seconds}s`} />
                    {(tool.package_names ?? []).map((packageName) => (
                      <ToolMeta key={packageName} label={packageName} />
                    ))}
                  </span>
                </span>
                <span className="col-span-2 flex items-center justify-end sm:col-span-1">
                  <span className={`text-xs font-medium ${isSelected ? "text-slate-900" : "text-slate-500"}`}>
                    {isSelected ? "연결됨" : "미연결"}
                  </span>
                </span>
              </button>
            );
          })}
          {!pagedTools.length ? (
            <div className="p-4 text-sm text-slate-500">
              {tools.length ? "검색 결과가 없습니다." : "등록된 툴이 없습니다."}
            </div>
          ) : null}
        </div>

        <div className={compact ? "mt-2" : "mt-3"}>
          <PaginationControls
            itemLabel="툴"
            page={currentPage}
            pageSize={pageSize}
            pageSizeOptions={pageSizeOptions}
            total={filteredTools.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </div>
      </div>
    </div>
  );
}

function ToolMeta({ label }: { label: string }) {
  return (
    <span className="inline-flex border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-500" style={{ borderRadius: 999 }}>
      {label}
    </span>
  );
}

function requiredToolDescription(tool: ToolSummary) {
  if (tool.tool_type === "rag") return "RAG 문서 사용 중: 질문 의미와 가까운 문서 청크 검색";
  if (tool.tool_type === "grep") return "RAG 문서 사용 중: 정확 키워드의 줄과 제목 문맥 검색, 버전 비교 및 과거 배포본 조회";
  return "문서 검색에 필요한 필수 툴";
}

function FilterButton({
  active,
  disabled,
  label,
  onClick,
}: {
  active: boolean;
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={`h-7 px-2 text-xs font-medium disabled:cursor-not-allowed ${
        active ? "bg-white text-slate-950 shadow-sm" : "text-slate-500 hover:text-slate-950"
      }`}
      style={{ borderRadius: 6 }}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
