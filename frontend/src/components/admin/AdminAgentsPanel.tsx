import { Ban, Bot, FolderOpen, Play, RotateCcw, Save, Search, Trash2, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { listModelProfileOptions } from "../../api/endpoints";
import { AgentModeToggle, AgentSetupGuide, ModelSummaryCard, type AgentRegistrationMode } from "../AgentRegistrationMode";
import { AgentIdentityFields } from "../AgentIdentityFields";
import { AgentSetupSummary, type AgentSetupItem } from "../AgentSetupSummary";
import { AgentStarterTemplates, type AgentStarterTemplate } from "../AgentStarterTemplates";
import { ModelPresetFields } from "../ModelPresetFields";
import { PaginationControls } from "../PaginationControls";
import { ToolMultiSelect } from "../ToolMultiSelect";
import { AgentReleaseHistory } from "../AgentReleaseHistory";
import { usePagination } from "../../hooks/usePagination";
import { AdminMetric, EmptyState, Field, StatusBadge, statusTone } from "./AdminUi";
import type { Agent, AgentCard, AgentVersion, Tool } from "../../types/domain";

type StudioFocusTab = "settings" | "documents" | "tools" | "test";

type Props = {
  adminAgents: Agent[];
  officialAgents: AgentCard[];
  tools: Tool[];
  selectedAgentId: string | null;
  name: string;
  description: string;
  prompt: string;
  modelProvider: string;
  modelName: string;
  temperature: number;
  maxTokens: number;
  toolIds: string[];
  testAgentId: string;
  testInput: string;
  testOutput: string;
  testing: boolean;
  onNew: () => void;
  onSelect: (id: string | null) => void;
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onPromptChange: (value: string) => void;
  onModelProviderChange: (value: string) => void;
  onModelNameChange: (value: string) => void;
  onTemperatureChange: (value: number) => void;
  onMaxTokensChange: (value: number) => void;
  onToolIdsChange: (value: string[]) => void;
  onTestAgentChange: (value: string) => void;
  onTestInputChange: (value: string) => void;
  onSave: () => void;
  onOpenStudioDraft: (id: string, detailTab?: StudioFocusTab) => void;
  onDisable: (id: string) => void;
  onReactivate: (id: string) => void;
  onArchive: (id?: string | null) => void;
  onRunTest: (id?: string) => void;
  openingDraftAgentId: string | null;
  disablingAgentId: string | null;
  reactivatingAgentId: string | null;
};

const statusLabel: Record<string, string> = {
  draft: "초안",
  published: "공개",
  active: "활성",
  inactive: "비활성",
  disabled: "Hub 중지",
  deleted: "보관",
  archived: "보관",
};

function displayVersion(agent: Agent): AgentVersion | undefined {
  const versionsByLatest = [...agent.versions].sort((a, b) => b.version_number - a.version_number);
  return (
    agent.versions.find((item) => item.id === agent.current_published_version_id)
    ?? versionsByLatest.find((item) => item.lifecycle_status === "published")
    ?? versionsByLatest.find((item) => item.lifecycle_status === "draft")
    ?? agent.versions[0]
  );
}

function canReactivateHub(agent: Agent, publishedAgentIds: Set<string>) {
  if (publishedAgentIds.has(agent.id)) return false;
  if (["archived", "deleted"].includes(agent.status)) return false;
  return agent.versions.some((version) => version.lifecycle_status === "disabled");
}

export function AdminAgentsPanel({
  adminAgents,
  officialAgents,
  tools,
  selectedAgentId,
  name,
  description,
  prompt,
  modelProvider,
  modelName,
  temperature,
  maxTokens,
  toolIds,
  testAgentId,
  testInput,
  testOutput,
  testing,
  onNew,
  onSelect,
  onNameChange,
  onDescriptionChange,
  onPromptChange,
  onModelProviderChange,
  onModelNameChange,
  onTemperatureChange,
  onMaxTokensChange,
  onToolIdsChange,
  onTestAgentChange,
  onTestInputChange,
  onSave,
  onOpenStudioDraft,
  onDisable,
  onReactivate,
  onArchive,
  onRunTest,
  openingDraftAgentId,
  disablingAgentId,
  reactivatingAgentId,
}: Props) {
  const { data: modelProfiles = [] } = useQuery({
    queryKey: ["model-profile-options", "chat"],
    queryFn: () => listModelProfileOptions("chat"),
  });
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<AgentRegistrationMode>("user");
  const activeTools = tools.filter((tool) => tool.status === "active");
  const publishedAgentIds = useMemo(() => new Set(officialAgents.map((agent) => agent.agent_id)), [officialAgents]);
  const statuses = useMemo(() => Array.from(new Set(adminAgents.map((agent) => agent.status))).sort(), [adminAgents]);
  const filteredAgents = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return adminAgents.filter((agent) => {
      const version = displayVersion(agent);
      const matchesStatus = !statusFilter || agent.status === statusFilter;
      const matchesQuery =
        !normalizedQuery
        || [agent.name, agent.short_description, agent.visibility, version?.model_name ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      return matchesStatus && matchesQuery;
    });
  }, [adminAgents, query, statusFilter]);
  const agentPagination = usePagination(filteredAgents, {
    initialPageSize: 10,
    resetKey: `${query.trim().toLowerCase()}|${statusFilter}|${adminAgents.length}`,
  });
  const pagedAgents = agentPagination.pagedItems;
  const draftCount = adminAgents.filter((agent) =>
    agent.versions.some((version) => version.lifecycle_status === "draft"),
  ).length;
  const inactiveCount = adminAgents.filter((agent) => ["inactive", "disabled", "deleted", "archived"].includes(agent.status)).length;
  const hasRegisteredModel = modelProfiles.length > 0;
  const selectedAgent = selectedAgentId ? adminAgents.find((agent) => agent.id === selectedAgentId) : null;
  const selectedDisplayVersion = selectedAgent ? displayVersion(selectedAgent) : undefined;
  const isExistingAgent = Boolean(selectedAgentId);
  const selectedDraftVersion = selectedAgent?.versions.find((version) => version.lifecycle_status === "draft");
  const selectedIsPublished = Boolean(selectedAgentId && publishedAgentIds.has(selectedAgentId));
  const selectedCanReactivate = Boolean(selectedAgent && canReactivateHub(selectedAgent, publishedAgentIds));
  const selectedDocumentToolCount = selectedDisplayVersion?.tools.filter((tool) => tool.tool_type === "rag" || tool.tool_type === "grep").length ?? 0;
  const hasBasicInfo = Boolean(name.trim() && description.trim());
  const hasPrompt = prompt.trim().length >= 40;
  const hasModelConfig = Boolean(hasRegisteredModel && modelProvider && modelName);
  const canSaveAgent = !isExistingAgent && hasBasicInfo && hasPrompt && hasModelConfig;
  const openingSelectedDraft = Boolean(selectedAgentId && openingDraftAgentId === selectedAgentId);
  const editorSetupItems: AgentSetupItem[] = [
    {
      id: "basic",
      label: "기본 정보",
      detail: hasBasicInfo ? `${name.trim()} · ${description.trim()}` : "Hub에 표시할 이름과 설명이 필요합니다.",
      status: hasBasicInfo ? "done" : "todo",
    },
    {
      id: "prompt",
      label: "지시문",
      detail: hasPrompt ? `${prompt.trim().length}자 작성됨` : "역할, 입력 기준, 출력 형식을 조금 더 구체화하세요.",
      status: hasPrompt ? "done" : "todo",
    },
    {
      id: "model",
      label: "모델",
      detail: hasModelConfig ? `${modelProvider} · ${modelName}` : "활성 모델 등록이 필요합니다.",
      status: hasModelConfig ? "done" : "warning",
    },
    {
      id: "tools",
      label: "Tools",
      detail: toolIds.length ? `${toolIds.length}개 연결` : "필요한 경우에만 연결합니다.",
      status: toolIds.length ? "done" : "info",
      optional: true,
    },
    {
      id: "test",
      label: "운영 테스트",
      detail: testOutput.trim() ? "최근 테스트 응답 확인됨" : "Hub 공개 버전에서 테스트할 수 있습니다.",
      status: testOutput.trim() ? "done" : "info",
      optional: true,
    },
  ];

  function openNewEditor() {
    onNew();
    setEditorOpen(true);
  }

  function openAgentEditor(id: string) {
    onSelect(id);
    setEditorOpen(true);
  }

  function applyStarterTemplate(template: AgentStarterTemplate) {
    onNameChange(template.name);
    onDescriptionChange(template.shortDescription);
    onPromptChange(template.prompt);
    onTestInputChange(template.testInput);
    const suggestedToolIds = findSuggestedToolIds(template);
    if (suggestedToolIds.length) {
      onToolIdsChange(Array.from(new Set([...toolIds, ...suggestedToolIds])));
    }
  }

  function findSuggestedToolIds(template: AgentStarterTemplate) {
    const keywords = template.toolKeywords.map((keyword) => keyword.toLowerCase());
    return activeTools
      .filter((tool) => {
        const haystack = `${tool.name} ${tool.description} ${tool.tool_type}`.toLowerCase();
        return keywords.some((keyword) => haystack.includes(keyword));
      })
      .map((tool) => tool.id)
      .slice(0, 3);
  }

  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">공식 에이전트 레지스트리</h3>
          <p className="mt-1 text-sm text-slate-500">운영자가 관리하는 공식 에이전트의 상태, 버전, 모델, 툴 연결을 확인합니다.</p>
        </div>
        <button className="button button-primary h-10" onClick={openNewEditor}>
          <Bot size={16} /> 새 공식 에이전트
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <AdminMetric density="compact" label="관리 대상" value={adminAgents.length} detail="registry" />
        <AdminMetric density="compact" label="Hub 공개" value={officialAgents.length} detail="catalog" />
        <AdminMetric density="compact" label="초안" value={draftCount} detail="draft version" />
        <AdminMetric density="compact" label="중지/보관" value={inactiveCount} detail="inactive" />
      </div>

      <div className="grid gap-2 border border-slate-200 bg-white p-3 md:grid-cols-[minmax(0,1fr)_13rem]" style={{ borderRadius: 8 }}>
        <label className="search-field">
          <Search className="search-field-icon" size={16} />
          <input
            className="input search-field-input"
            placeholder="이름, 설명, 모델 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <select className="input" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="">모든 상태</option>
          {statuses.map((status) => (
            <option key={status} value={status}>{statusLabel[status] ?? status}</option>
          ))}
        </select>
      </div>

      <PaginationControls
        itemLabel="공식 Agent"
        page={agentPagination.currentPage}
        pageSize={agentPagination.pageSize}
        pageSizeOptions={[10, 20, 50]}
        placement="top"
        variant="compact"
        total={agentPagination.total}
        onPageChange={agentPagination.setPage}
        onPageSizeChange={agentPagination.setPageSize}
      />

      <div className="hidden overflow-x-auto border border-slate-200 bg-white lg:block" style={{ borderRadius: 8 }}>
        <table className="w-full min-w-[1080px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
            <tr>
              <th className="px-3 py-2">에이전트</th>
              <th className="px-3 py-2">상태</th>
              <th className="px-3 py-2">버전</th>
              <th className="px-3 py-2">모델</th>
              <th className="px-3 py-2">툴</th>
              <th className="px-3 py-2">배포일</th>
              <th className="px-3 py-2">Hub</th>
              <th className="px-3 py-2 text-right">작업</th>
            </tr>
          </thead>
          <tbody>
            {pagedAgents.map((agent) => {
              const version = displayVersion(agent);
              const isHubPublished = publishedAgentIds.has(agent.id);
              const canReactivate = canReactivateHub(agent, publishedAgentIds);
              const isChangingHub = disablingAgentId === agent.id || reactivatingAgentId === agent.id;
              return (
                <tr key={agent.id} className={`border-t border-slate-100 ${selectedAgentId === agent.id ? "bg-sky-50/60" : ""}`}>
                  <td className="px-3 py-2">
                    <button className="block max-w-96 truncate text-left font-semibold text-slate-950" onClick={() => openAgentEditor(agent.id)}>
                      {agent.name}
                    </button>
                    <div className="max-w-96 truncate text-xs text-slate-500">{agent.short_description}</div>
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge tone={statusTone(agent.status)}>{statusLabel[agent.status] ?? agent.status}</StatusBadge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {version ? `v${version.version_number} · ${statusLabel[version.lifecycle_status] ?? version.lifecycle_status}` : "-"}
                  </td>
                  <td className="max-w-48 truncate px-3 py-2 text-slate-600">{version?.model_name ?? "-"}</td>
                  <td className="px-3 py-2 tabular-nums">{version?.tools.length ?? 0}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-500">{version ? formatPublishedAt(version) : "-"}</td>
                  <td className="px-3 py-2">
                    <StatusBadge tone={isHubPublished ? "green" : canReactivate ? "amber" : "slate"}>
                      {isHubPublished ? "공개" : canReactivate ? "재개 가능" : "비공개"}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <button className="button h-8 text-xs" onClick={() => openAgentEditor(agent.id)}>상세</button>
                      <button
                        className="button h-8 px-2"
                        title={isHubPublished ? "운영 테스트" : "Hub 공개 후 테스트할 수 있습니다"}
                        aria-label="운영 테스트"
                        disabled={!isHubPublished || isChangingHub}
                        onClick={() => onRunTest(agent.id)}
                      >
                        <Play size={13} />
                      </button>
                      {isHubPublished ? (
                        <button className="button h-8 px-2" title="Hub 중지" aria-label="Hub 중지" disabled={isChangingHub} onClick={() => onDisable(agent.id)}>
                          <Ban size={13} />
                        </button>
                      ) : (
                        <button
                          className="button h-8 px-2"
                          title={canReactivate ? "Hub 재개" : "재개할 공개 버전이 없습니다"}
                          aria-label="Hub 재개"
                          disabled={!canReactivate || isChangingHub}
                          onClick={() => onReactivate(agent.id)}
                        >
                          <RotateCcw size={13} />
                        </button>
                      )}
                      <button className="button h-8 px-2" title="보관" aria-label="보관" onClick={() => onArchive(agent.id)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-2 lg:hidden">
        {pagedAgents.map((agent) => {
          const isHubPublished = publishedAgentIds.has(agent.id);
          const canReactivate = canReactivateHub(agent, publishedAgentIds);
          const isChangingHub = disablingAgentId === agent.id || reactivatingAgentId === agent.id;
          return (
            <div key={agent.id} className="border border-slate-200 bg-white p-3 text-sm" style={{ borderRadius: 8 }}>
              <div className="flex items-start justify-between gap-3">
                <button className="min-w-0 text-left" onClick={() => openAgentEditor(agent.id)}>
                  <div className="truncate font-semibold">{agent.name}</div>
                  <div className="truncate text-xs text-slate-500">{agent.short_description}</div>
                </button>
                <StatusBadge tone={statusTone(agent.status)}>{statusLabel[agent.status] ?? agent.status}</StatusBadge>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{displayVersion(agent)?.model_name ?? "모델 없음"}</span>
                <span>{displayVersion(agent)?.tools.length ?? 0} tools</span>
                <span>{formatPublishedAt(displayVersion(agent))}</span>
                <span>{isHubPublished ? "Hub 공개" : canReactivate ? "Hub 재개 가능" : "비공개"}</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1">
                <button className="button h-8 text-xs" onClick={() => openAgentEditor(agent.id)}>상세</button>
                <button className="button h-8 text-xs" disabled={!isHubPublished || isChangingHub} onClick={() => onRunTest(agent.id)}>테스트</button>
                {isHubPublished ? (
                  <button className="button h-8 text-xs" disabled={isChangingHub} onClick={() => onDisable(agent.id)}>Hub 중지</button>
                ) : (
                  <button className="button h-8 text-xs" disabled={!canReactivate || isChangingHub} onClick={() => onReactivate(agent.id)}>Hub 재개</button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <PaginationControls
        itemLabel="공식 Agent"
        page={agentPagination.currentPage}
        pageSize={agentPagination.pageSize}
        pageSizeOptions={[10, 20, 50]}
        placement="bottom"
        total={agentPagination.total}
        onPageChange={agentPagination.setPage}
        onPageSizeChange={agentPagination.setPageSize}
      />

      {!filteredAgents.length ? (
        <EmptyState
          title={adminAgents.length ? "조건에 맞는 에이전트가 없습니다" : "공식 에이전트가 없습니다"}
          description={adminAgents.length ? "검색어와 상태 필터를 조정하세요." : "상단의 새 공식 에이전트 버튼으로 등록을 시작하세요."}
        />
      ) : null}

      {editorOpen ? (
        <div className="fixed inset-0 z-40">
          <button className="absolute inset-0 cursor-default bg-slate-950/20" aria-label={isExistingAgent ? "상세 닫기" : "편집 닫기"} onClick={() => setEditorOpen(false)} />
          <aside className="absolute bottom-3 right-3 top-3 flex w-[min(35rem,calc(100vw-1.5rem))] flex-col overflow-hidden border border-slate-200 bg-white shadow-xl" style={{ borderRadius: 8 }}>
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
              <div className="min-w-0">
                <h3 className="truncate text-lg font-semibold">{isExistingAgent ? "공식 에이전트 상세" : "공식 에이전트 등록"}</h3>
                <p className="mt-1 text-sm text-slate-500">
                  {isExistingAgent ? "운영 상태를 확인하고 수정은 Studio 내 초안에서 진행합니다." : "필요한 설정만 작성하고 등록합니다."}
                </p>
              </div>
              <button className="button h-8 px-2" aria-label={isExistingAgent ? "상세 닫기" : "편집 닫기"} onClick={() => setEditorOpen(false)}>
                <X size={15} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-auto p-4">
              <div className="grid gap-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <AgentModeToggle mode={editorMode} canUseDeveloperMode onChange={setEditorMode} />
                  <span className="text-xs text-slate-500">
                    사용자 모드는 등록 순서를, 개발자 모드는 런타임 값을 강조합니다.
                  </span>
                </div>
                <AgentSetupGuide mode={editorMode} isAdmin />
                <AgentSetupSummary
                  title={isExistingAgent ? "운영 구성 요약" : "공식 등록 준비"}
                  subtitle={isExistingAgent ? "기존 공식 Agent는 여기에서 직접 수정하지 않습니다." : "저장 전에 운영 노출 정보, 지시문, 모델, 툴 구성을 확인합니다."}
                  items={editorSetupItems}
                  compact
                />
                {isExistingAgent ? (
                  <div className="border border-amber-200 bg-amber-50 p-3 text-sm leading-6 text-amber-900" style={{ borderRadius: 8 }}>
                    운영 버전과 초안 충돌을 막기 위해 이 화면은 상세 확인 전용입니다. 변경이 필요하면 Studio의 내 초안에서 수정하세요.
                  </div>
                ) : null}
                {isExistingAgent ? (
                  <div className="border border-sky-200 bg-sky-50 p-3 text-sm leading-6 text-sky-900" style={{ borderRadius: 8 }}>
                    <div className="font-semibold">가이드 문서 RAG</div>
                    <div className="mt-1 text-xs leading-5 text-sky-800">
                      Studio 초안의 문서 탭에서 Tool 작성 가이드를 RAG 검색 문서로 업로드하면, 이 Agent가 RAG/Grep Tools로 참고합니다.
                    </div>
                    <div className="mt-2 text-xs font-medium text-sky-800">문서 검색 Tool {selectedDocumentToolCount}/2 연결</div>
                  </div>
                ) : null}
                {selectedAgent ? (
                  <AgentReleaseHistory
                    agent={selectedAgent}
                    currentVersionId={selectedAgent.current_published_version_id}
                    defaultExpanded
                  />
                ) : null}

                {!isExistingAgent ? <AgentStarterTemplates compact onSelect={applyStarterTemplate} /> : null}

                <section className="grid gap-3">
                  <div>
                    <h4 className="font-semibold">기본 정보</h4>
                    <p className="text-xs text-slate-500">Hub에 노출될 이름과 운영 프롬프트를 관리합니다.</p>
                  </div>
                  <select
                    className="input"
                    value={selectedAgentId ?? ""}
                    onChange={(event) => {
                      const nextId = event.target.value || null;
                      if (nextId) {
                        onSelect(nextId);
                      } else {
                        onNew();
                      }
                    }}
                  >
                    <option value="">새 공식 에이전트</option>
                    {adminAgents.map((agent) => (
                      <option key={agent.id} value={agent.id}>{agent.name} · {statusLabel[agent.status] ?? agent.status}</option>
                    ))}
                  </select>
                  <AgentIdentityFields
                    name={name}
                    description={description}
                    disabled={isExistingAgent}
                    compact
                    namePlaceholder="예: 공통 변경 절차 도우미"
                    onNameChange={onNameChange}
                    onDescriptionChange={onDescriptionChange}
                  />
                  <Field label={editorMode === "developer" ? "System prompt" : "에이전트 지시문"}>
                    <textarea
                      className="input min-h-36"
                      placeholder="역할, 사용할 근거, 제한사항, 답변 형식을 순서대로 적어주세요."
                      value={prompt}
                      disabled={isExistingAgent}
                      onChange={(event) => onPromptChange(event.target.value)}
                    />
                  </Field>
                </section>

                <section className="grid gap-3 border-t border-slate-100 pt-4">
                  <div>
                    <h4 className="font-semibold">{editorMode === "developer" ? "모델과 툴" : "참고 기능"}</h4>
                    <p className="text-xs text-slate-500">
                      {editorMode === "developer" ? "관리자가 등록한 모델 프리셋과 실행 가능한 툴을 연결합니다." : "사용자에게 필요한 기능만 고르고, 모델 상세값은 개발자 모드에서 조정합니다."}
                    </p>
                  </div>
                  {editorMode === "developer" ? (
                    <ModelPresetFields
                      provider={modelProvider}
                      modelName={modelName}
                      temperature={temperature}
                      maxTokens={maxTokens}
                      disabled={isExistingAgent}
                      registeredOnly
                      onProviderChange={onModelProviderChange}
                      onModelNameChange={onModelNameChange}
                      onTemperatureChange={onTemperatureChange}
                      onMaxTokensChange={onMaxTokensChange}
                    />
                  ) : (
                    <ModelSummaryCard provider={modelProvider} modelName={modelName} temperature={temperature} maxTokens={maxTokens} />
                  )}
                  <ToolMultiSelect
                    label="연결 Tools"
                    tools={activeTools}
                    selectedToolIds={toolIds}
                    defaultPageSize={3}
                    disabled={isExistingAgent}
                    onChange={onToolIdsChange}
                  />
                </section>

                <section className="grid gap-3 border-t border-slate-100 pt-4">
                  <div>
                    <h4 className="font-semibold">운영 테스트</h4>
                    <p className="text-xs text-slate-500">공개된 에이전트만 실제 채팅 스트림으로 검증합니다.</p>
                  </div>
                  <select className="input" value={testAgentId} onChange={(event) => onTestAgentChange(event.target.value)}>
                    <option value="">공식 에이전트 선택</option>
                    {officialAgents.map((agent) => (
                      <option key={agent.agent_id} value={agent.agent_id}>{agent.name} · v{agent.version_number}</option>
                    ))}
                  </select>
                  <textarea className="input min-h-20" value={testInput} onChange={(event) => onTestInputChange(event.target.value)} />
                  <button className="button" disabled={!testAgentId || testing || !testInput.trim()} onClick={() => onRunTest()}>
                    <Play size={16} /> {testing ? "테스트 중" : "테스트 실행"}
                  </button>
                  {testOutput ? (
                    <pre className="max-h-56 overflow-auto border border-slate-200 bg-slate-50 p-3 text-xs whitespace-pre-wrap" style={{ borderRadius: 6 }}>
                      {testOutput}
                    </pre>
                  ) : null}
                </section>
              </div>
            </div>

            <div className="grid gap-2 border-t border-slate-200 p-4 sm:grid-cols-3">
              {isExistingAgent ? (
                <button
                  className="button button-primary"
                  disabled={!selectedAgentId || openingSelectedDraft}
                  title={selectedDraftVersion ? "Studio 초안의 문서 탭에서 RAG 가이드를 관리합니다." : "운영 버전을 복사해 문서/RAG 관리용 초안을 만듭니다."}
                  onClick={() => selectedAgentId && onOpenStudioDraft(selectedAgentId, "documents")}
                >
                  <FolderOpen size={16} /> {openingSelectedDraft ? "여는 중" : selectedDraftVersion ? "문서/RAG 열기" : "문서/RAG 초안 만들기"}
                </button>
              ) : (
                <button
                  className="button button-primary"
                  disabled={!canSaveAgent}
                  title={canSaveAgent ? "등록" : "이름, 설명, 지시문, 활성 모델을 확인하세요."}
                  onClick={onSave}
                >
                  <Save size={16} /> 등록
                </button>
              )}
              {selectedIsPublished ? (
                <button className="button" disabled={!selectedAgentId || disablingAgentId === selectedAgentId} onClick={() => selectedAgentId && onDisable(selectedAgentId)}>
                  <Ban size={16} /> Hub 중지
                </button>
              ) : (
                <button className="button" disabled={!selectedCanReactivate || reactivatingAgentId === selectedAgentId} onClick={() => selectedAgentId && onReactivate(selectedAgentId)}>
                  <RotateCcw size={16} /> Hub 재개
                </button>
              )}
              <button className="button" disabled={!selectedAgentId} onClick={() => onArchive(selectedAgentId)}>
                <Trash2 size={16} /> 보관
              </button>
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  );
}

function formatPublishedAt(version?: AgentVersion) {
  if (!version) return "-";
  const value = stringValue(version.runtime_config_json?.published_at) || version.updated_at || version.created_at || "";
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value : "";
}
