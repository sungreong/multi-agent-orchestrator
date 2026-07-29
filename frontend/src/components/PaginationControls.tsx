import { ChevronLeft, ChevronRight } from "lucide-react";

type Props = {
  itemLabel: string;
  page: number;
  pageSize: number;
  total: number;
  pageSizeOptions?: number[];
  placement?: "top" | "bottom" | "plain";
  variant?: "default" | "compact";
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
};

export function PaginationControls({
  itemLabel,
  page,
  pageSize,
  total,
  pageSizeOptions = [8, 12, 20],
  placement = "bottom",
  variant = "default",
  onPageChange,
  onPageSizeChange,
}: Props) {
  if (total <= Math.min(...pageSizeOptions)) return null;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(page, 1), pageCount);
  const start = total ? (currentPage - 1) * pageSize + 1 : 0;
  const end = Math.min(total, currentPage * pageSize);

  function changePage(nextPage: number) {
    onPageChange(Math.min(Math.max(nextPage, 1), pageCount));
  }

  const frameClass =
    placement === "top"
      ? "border-b border-slate-200 pb-2"
      : placement === "bottom"
        ? "border-t border-slate-200 pt-3"
        : "";
  const controlHeight = variant === "compact" ? "h-8" : "h-9";
  const selectWidth = variant === "compact" ? "w-[4.75rem]" : "w-[5.25rem]";
  const buttonSize = variant === "compact" ? "h-8 w-8" : "h-9 w-9";
  const pageText = `${currentPage}/${pageCount}`;

  return (
    <nav
      className={`flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 ${frameClass}`}
      aria-label={`${itemLabel} 페이지네이션`}
    >
      <span className="min-w-0 font-medium text-slate-600">
        {itemLabel} {start}-{end} / {total}
      </span>
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        <label className="inline-flex min-w-0 items-center gap-2">
          <span className="shrink-0 leading-tight text-slate-500">페이지당</span>
          <select
            className={`select-input ${controlHeight} ${selectWidth} shrink-0 py-0 pr-8 text-sm font-semibold tabular-nums text-slate-950`}
            aria-label="페이지당 항목 수"
            value={pageSize}
            onChange={(event) => {
              onPageSizeChange(Number(event.target.value));
              onPageChange(1);
            }}
          >
            {pageSizeOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <div className="inline-flex shrink-0 items-center gap-1">
          <button
            className={`button ${buttonSize} px-0 text-slate-700 disabled:bg-slate-50 disabled:text-slate-400 disabled:opacity-100`}
            disabled={currentPage <= 1}
            aria-label="이전 페이지"
            title="이전 페이지"
            onClick={() => changePage(currentPage - 1)}
          >
            <ChevronLeft size={15} />
          </button>
          <span
            className="min-w-[3.75rem] rounded-md border border-slate-200 bg-white px-2 py-1 text-center font-semibold tabular-nums text-slate-900"
            aria-label={`현재 ${currentPage}페이지, 전체 ${pageCount}페이지`}
            title={pageText}
          >
            {pageText}
          </span>
          <button
            className={`button ${buttonSize} px-0 text-slate-700 disabled:bg-slate-50 disabled:text-slate-400 disabled:opacity-100`}
            disabled={currentPage >= pageCount}
            aria-label="다음 페이지"
            title="다음 페이지"
            onClick={() => changePage(currentPage + 1)}
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </nav>
  );
}
