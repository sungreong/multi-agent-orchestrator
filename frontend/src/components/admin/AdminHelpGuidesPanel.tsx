import { BookOpenText, Save, Search } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { listAdminHelpGuides, updateAdminHelpGuide } from "../../api/endpoints";
import { PaginationControls } from "../PaginationControls";
import { usePagination } from "../../hooks/usePagination";
import { useToastStore } from "../../stores/toastStore";
import type { HelpGuide } from "../../types/domain";
import { AdminMetric, EmptyState, Field, StatusBadge, statusTone } from "./AdminUi";

type GuideDraft = {
  title: string;
  body: string;
  examplesText: string;
  status: HelpGuide["status"];
};

export function AdminHelpGuidesPanel() {
  const queryClient = useQueryClient();
  const showToast = useToastStore((state) => state.show);
  const { data: guides = [], isLoading } = useQuery({
    queryKey: ["admin-help-guides"],
    queryFn: listAdminHelpGuides,
  });
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<GuideDraft | null>(null);
  const [saving, setSaving] = useState(false);

  const selected = guides.find((guide) => guide.guide_key === selectedKey) ?? guides[0];
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return guides;
    return guides.filter((guide) =>
      `${guide.guide_key} ${guide.surface} ${guide.category} ${guide.title} ${guide.body}`.toLowerCase().includes(keyword),
    );
  }, [guides, query]);
  const guidePagination = usePagination(filtered, {
    initialPageSize: 8,
    resetKey: `${query.trim().toLowerCase()}|${guides.length}`,
  });
  const pagedGuides = guidePagination.pagedItems;

  useEffect(() => {
    if (!guides.length) return;
    if (!selectedKey || !guides.some((guide) => guide.guide_key === selectedKey)) {
      setSelectedKey(guides[0].guide_key);
    }
  }, [guides, selectedKey]);

  useEffect(() => {
    if (!selected) {
      setDraft(null);
      return;
    }
    setDraft({
      title: selected.title,
      body: selected.body,
      examplesText: selected.examples_json.join("\n"),
      status: selected.status,
    });
  }, [selected]);

  const changed = Boolean(
    selected &&
      draft &&
      (draft.title !== selected.title ||
        draft.body !== selected.body ||
        draft.examplesText !== selected.examples_json.join("\n") ||
        draft.status !== selected.status),
  );
  const canSave = Boolean(changed && draft?.title.trim() && draft?.body.trim() && !saving);

  async function save() {
    if (!selected || !draft || saving) return;
    setSaving(true);
    try {
      await updateAdminHelpGuide(selected.guide_key, {
        title: draft.title.trim(),
        body: draft.body.trim(),
        examples_json: splitExamples(draft.examplesText),
        status: draft.status,
      });
      await queryClient.invalidateQueries({ queryKey: ["admin-help-guides"] });
      await queryClient.invalidateQueries({ queryKey: ["help-guides"] });
      showToast({ kind: "success", title: "도움말 저장됨", message: "사용자 화면의 ? 도움말에 반영됩니다." });
    } catch (error) {
      showToast({
        kind: "error",
        title: "도움말 저장 실패",
        message: error instanceof Error ? error.message : "잠시 후 다시 시도하세요.",
        durationMs: 7000,
      });
    } finally {
      setSaving(false);
    }
  }

  if (isLoading) {
    return <div className="panel p-4 text-sm text-slate-500">도움말 문서를 불러오는 중...</div>;
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <AdminMetric density="compact" label="도움말" value={guides.length} detail="관리 문서" />
        <AdminMetric density="compact" label="활성" value={guides.filter((guide) => guide.status === "active").length} detail="사용자 화면 표시" />
        <AdminMetric density="compact" label="분류" value={new Set(guides.map((guide) => guide.category)).size} detail="입력 흐름별 그룹" />
      </div>

      <div className="grid gap-3 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <section className="grid content-start gap-2 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
          <div className="flex items-center gap-2">
            <BookOpenText size={16} />
            <div className="font-semibold">가이드 문서</div>
          </div>
          <div className="search-field">
            <Search className="search-field-icon" size={15} />
            <input
              className="input search-field-input-sm h-9"
              value={query}
              placeholder="키, 제목, 분류 검색"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <PaginationControls
            itemLabel="가이드"
            page={guidePagination.currentPage}
            pageSize={guidePagination.pageSize}
            pageSizeOptions={[8, 16, 32]}
            placement="top"
            variant="compact"
            total={guidePagination.total}
            onPageChange={guidePagination.setPage}
            onPageSizeChange={guidePagination.setPageSize}
          />
          <div className="grid max-h-[34rem] gap-2 overflow-auto pr-1">
            {pagedGuides.map((guide) => (
              <button
                key={guide.guide_key}
                className={`grid gap-1 border p-2 text-left text-sm ${
                  selected?.guide_key === guide.guide_key ? "border-slate-900 bg-slate-50" : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
                style={{ borderRadius: 8 }}
                onClick={() => setSelectedKey(guide.guide_key)}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-slate-900">{guide.title}</span>
                  <StatusBadge tone={statusTone(guide.status)}>{guide.status}</StatusBadge>
                </span>
                <span className="truncate text-xs text-slate-500">{guide.category} · {guide.guide_key}</span>
              </button>
            ))}
            {!filtered.length ? <EmptyState title="검색 결과 없음" description="검색어를 줄여 다시 확인하세요." /> : null}
          </div>
          <PaginationControls
            itemLabel="가이드"
            page={guidePagination.currentPage}
            pageSize={guidePagination.pageSize}
            pageSizeOptions={[8, 16, 32]}
            placement="bottom"
            variant="compact"
            total={guidePagination.total}
            onPageChange={guidePagination.setPage}
            onPageSizeChange={guidePagination.setPageSize}
          />
        </section>

        <section className="grid content-start gap-3 border border-slate-200 bg-white p-3" style={{ borderRadius: 8 }}>
          {selected && draft ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase text-slate-500">{selected.surface} · {selected.category}</div>
                  <h3 className="mt-1 truncate text-lg font-semibold text-slate-950">{selected.guide_key}</h3>
                </div>
                <button className="button button-primary h-10" disabled={!canSave} onClick={save}>
                  <Save size={16} /> 저장
                </button>
              </div>
              <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_12rem]">
                <Field label="제목">
                  <input
                    className="input"
                    value={draft.title}
                    maxLength={255}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  />
                </Field>
                <Field label="상태">
                  <select
                    className="input"
                    value={draft.status}
                    onChange={(event) => setDraft({ ...draft, status: event.target.value as HelpGuide["status"] })}
                  >
                    <option value="active">active</option>
                    <option value="inactive">inactive</option>
                  </select>
                </Field>
              </div>
              <Field label="본문">
                <textarea
                  className="input min-h-44 leading-6"
                  value={draft.body}
                  maxLength={4000}
                  onChange={(event) => setDraft({ ...draft, body: event.target.value })}
                />
              </Field>
              <Field label="예시">
                <textarea
                  className="input min-h-24 leading-6"
                  value={draft.examplesText}
                  placeholder="한 줄에 하나씩 입력"
                  onChange={(event) => setDraft({ ...draft, examplesText: event.target.value })}
                />
              </Field>
              <div className="border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500" style={{ borderRadius: 8 }}>
                도움말은 사용자 화면의 ? 아이콘에 표시됩니다. 제목과 본문은 필수이며, 키는 화면 연결용이라 수정하지 않습니다.
              </div>
            </>
          ) : (
            <EmptyState title="선택된 도움말 없음" description="왼쪽 목록에서 편집할 문서를 선택하세요." />
          )}
        </section>
      </div>
    </div>
  );
}

function splitExamples(value: string) {
  return value
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 5);
}
