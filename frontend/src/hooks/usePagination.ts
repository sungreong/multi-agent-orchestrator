import { useEffect, useMemo, useState } from "react";

type PaginationOptions = {
  initialPageSize?: number;
  resetKey?: string;
};

export function usePagination<T>(items: T[], { initialPageSize = 10, resetKey = "" }: PaginationOptions = {}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pagedItems = useMemo(
    () => items.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [currentPage, items, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [pageSize, resetKey]);

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  return {
    currentPage,
    pageSize,
    pagedItems,
    setPage,
    setPageSize,
    total: items.length,
  };
}
