import { FileText, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { searchAgentGrep, searchAgentRag } from "../api/endpoints";
import type {
  GrepSearchMatch,
  GrepSearchResponse,
  PromptAsset,
  RagSearchMatch,
  RagSearchResponse,
} from "../types/domain";

type SearchMode = "rag" | "grep";
type SearchMatch = RagSearchMatch | GrepSearchMatch;
type SearchResult = RagSearchResponse | GrepSearchResponse;

type Props = {
  agentId: string;
  versionId?: string;
  assets: PromptAsset[];
  mode?: SearchMode;
  open: boolean;
  onClose: () => void;
};

const modeCopy: Record<SearchMode, { title: string; description: string; resultLabel: string; badge: string }> = {
  rag: {
    title: "RAG 조회",
    description: "질문 의미와 가까운 문서 청크를 유사도 점수로 확인합니다.",
    resultLabel: "청크",
    badge: "유사도 score 0~1",
  },
  grep: {
    title: "Grep 조회",
    description: "정확 키워드가 등장한 줄, 섹션, 문서 경로를 확인합니다.",
    resultLabel: "구간",
    badge: "키워드 줄 검색",
  },
};

export function RagSearchModal({ agentId, versionId, assets, mode = "rag", open, onClose }: Props) {
  const searchableAssets = useMemo(
    () =>
      assets.filter(
        (asset) =>
          asset.usage_mode === "rag" &&
          (mode === "rag" || ["md", "markdown", "txt", "text"].includes(asset.file_type)),
      ),
    [assets, mode],
  );
  const [query, setQuery] = useState("");
  const [topK, setTopK] = useState(4);
  const [maxResults, setMaxResults] = useState(8);
  const [contextMode, setContextMode] = useState<"lines" | "paragraph" | "section">("section");
  const [matchMode, setMatchMode] = useState<"any" | "all">("any");
  const [contextLines, setContextLines] = useState(4);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const request = useRef(0);
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<SearchResult | null>(null);

  useEffect(() => {
    resetSearchView();
    if (!open) return;
    setSelectedAssetIds((current) => {
      const available = new Set(searchableAssets.map((asset) => asset.id));
      const next = current.filter((id) => available.has(id));
      return next.length ? next : searchableAssets.map((asset) => asset.id);
    });
  }, [mode, open, searchableAssets, versionId]);

  if (!open) return null;

  const selectedAssets = searchableAssets.filter((asset) => selectedAssetIds.includes(asset.id));
  const matches = result?.matches ?? [];
  const selectedMatch = matches[selectedIndex] as SearchMatch | undefined;
  const copy = modeCopy[mode];
  const canSearch = Boolean(versionId && query.trim() && selectedAssetIds.length && !searching);

  function resetSearchView() {
    request.current++;
    setSearching(false);
    setOffset(0);
    setSearchError("");
    setResult(null);
    setSelectedIndex(0);
  }

  function toggleAsset(assetId: string) {
    resetSearchView();
    setSelectedAssetIds((current) =>
      current.includes(assetId)
        ? current.filter((id) => id !== assetId)
        : [...current, assetId],
    );
  }

  async function runSearch(page = 0) {
    if (!canSearch) return;
    const id = ++request.current;
    setSearching(true);
    setSearchError("");
    try {
      const payload = {
        query: query.trim(),
        version_id: versionId,
        prompt_asset_ids: selectedAssetIds,
      };
      const nextResult =
        mode === "rag"
          ? await searchAgentRag(agentId, { ...payload, top_k: topK })
          : await searchAgentGrep(agentId, {
              ...payload,
              context_mode: contextMode,
              match_mode: matchMode,
              context_lines: contextLines,
              max_results: maxResults,
              offset: page,
            });
      if (id !== request.current) return;
      setOffset(page);
      setSelectedIndex(0);
      setResult(nextResult);
    } catch (error) {
      if (id !== request.current) return;
      setSearchError(error instanceof Error ? error.message : `${copy.title}에 실패했습니다.`);
    } finally {
      if (id === request.current) setSearching(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50">
      <button className="absolute inset-0 cursor-default bg-slate-950/30" aria-label={`${copy.title} 닫기`} onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        className="absolute inset-3 flex flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl"
        style={{ borderRadius: 8 }}
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold text-slate-950">{copy.title}</h3>
            <p className="mt-1 text-sm text-slate-500">{copy.description}</p>
          </div>
          <button className="button h-9 px-2" aria-label={`${copy.title} 닫기`} onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 gap-0 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <aside className="grid min-h-0 content-start gap-4 overflow-y-auto overflow-x-hidden border-b border-slate-200 bg-slate-50 p-4 lg:border-b-0 lg:border-r">
            <section className="grid gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-950">검색 조건</div>
                <div className="mt-1 text-xs text-slate-500">
                  {mode === "rag" ? "문장형 질문을 입력합니다." : "쉼표나 줄바꿈으로 여러 키워드를 입력할 수 있습니다."}
                </div>
              </div>
              <textarea
                className="input min-h-28 resize-y break-words"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  resetSearchView();
                }}
                placeholder={mode === "rag" ? "질문이나 의미 검색 문장을 입력" : "예: 담당자, 문서 번호"}
              />
              {mode === "rag" ? (
                <label className="grid gap-1 text-xs font-semibold text-slate-600">
                  결과 수
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={20}
                    value={topK}
                    onChange={(event) => {
                      setTopK(Math.max(1, Math.min(20, Number(event.target.value) || 1)));
                      resetSearchView();
                    }}
                  />
                </label>
              ) : (
                <div className="grid gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1 text-xs font-semibold text-slate-600">
                      문맥
                      <select
                        className="input"
                        value={contextMode}
                        onChange={(event) => {
                          setContextMode(event.target.value as "lines" | "paragraph" | "section");
                          resetSearchView();
                        }}
                      >
                        <option value="section">section</option>
                        <option value="paragraph">paragraph</option>
                        <option value="lines">lines</option>
                      </select>
                    </label>
                    <label className="grid gap-1 text-xs font-semibold text-slate-600">
                      매칭
                      <select
                        className="input"
                        value={matchMode}
                        onChange={(event) => {
                          setMatchMode(event.target.value as "any" | "all");
                          resetSearchView();
                        }}
                      >
                        <option value="any">any</option>
                        <option value="all">all</option>
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1 text-xs font-semibold text-slate-600">
                      주변 줄
                      <input
                        className="input"
                        type="number"
                        min={0}
                        max={30}
                        value={contextLines}
                        onChange={(event) => {
                          setContextLines(Math.max(0, Math.min(30, Number(event.target.value) || 0)));
                          resetSearchView();
                        }}
                      />
                    </label>
                    <label className="grid gap-1 text-xs font-semibold text-slate-600">
                      결과 수
                      <input
                        className="input"
                        type="number"
                        min={1}
                        max={20}
                        value={maxResults}
                        onChange={(event) => {
                          setMaxResults(Math.max(1, Math.min(20, Number(event.target.value) || 1)));
                          resetSearchView();
                        }}
                      />
                    </label>
                  </div>
                </div>
              )}
              <button className="button button-primary h-10" disabled={!canSearch} onClick={() => runSearch()}>
                <Search size={16} /> {searching ? "조회 중" : "조회"}
              </button>
              {!selectedAssetIds.length ? (
                <div className="border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800" style={{ borderRadius: 6 }}>
                  검색할 문서를 하나 이상 선택하세요.
                </div>
              ) : null}
              {searchError ? (
                <div className="break-words border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700" style={{ borderRadius: 6 }}>
                  {searchError}
                </div>
              ) : null}
            </section>

            <section className="grid min-h-0 gap-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-950">문서 필터</div>
                  <div className="mt-1 text-xs text-slate-500">{selectedAssetIds.length}/{searchableAssets.length}개 선택</div>
                </div>
                <div className="flex gap-1">
                  <button
                    className="button h-8 px-2 text-xs"
                    onClick={() => {
                      setSelectedAssetIds(searchableAssets.map((asset) => asset.id));
                      resetSearchView();
                    }}
                  >
                    전체
                  </button>
                  <button
                    className="button h-8 px-2 text-xs"
                    onClick={() => {
                      setSelectedAssetIds([]);
                      resetSearchView();
                    }}
                  >
                    해제
                  </button>
                </div>
              </div>
              <div className="grid max-h-72 gap-2 overflow-y-auto overflow-x-hidden pr-1">
                {searchableAssets.map((asset) => (
                  <label key={asset.id} className="flex min-w-0 cursor-pointer items-start gap-2 border border-slate-200 bg-white p-2 text-sm" style={{ borderRadius: 6 }}>
                    <input
                      type="checkbox"
                      className="mt-1 shrink-0"
                      checked={selectedAssetIds.includes(asset.id)}
                      onChange={() => toggleAsset(asset.id)}
                    />
                    <span className="min-w-0 overflow-hidden">
                      <span className="block truncate font-semibold text-slate-800" title={asset.file_name}>{asset.file_name}</span>
                      <span className="block truncate text-xs text-slate-500" title={asset.content_path || "저장 경로 없음"}>{asset.content_path || "저장 경로 없음"}</span>
                    </span>
                  </label>
                ))}
                {!searchableAssets.length ? (
                  <div className="border border-dashed border-slate-300 bg-white p-3 text-sm text-slate-500" style={{ borderRadius: 6 }}>
                    {mode === "rag" ? "RAG 검색 문서가 없습니다." : "Grep 가능한 md/txt RAG 문서가 없습니다."}
                  </div>
                ) : null}
              </div>
            </section>
          </aside>

          <main className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] p-4">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-950">검색 결과</div>
                <div className="mt-1 text-xs text-slate-500">
                  {result ? `${matches.length}개 ${copy.resultLabel} · ${selectedAssets.length}개 문서 필터` : "조회하면 테이블과 상세 미리보기가 표시됩니다."}
                  {isGrepResult(result) ? ` · 키워드 ${result.keywords.join(", ")}` : ""}
                </div>
              </div>
              {isGrepResult(result) && (offset > 0 || result.next_offset != null) && (
                <div className="flex items-center gap-2 text-xs">
                  <button className="button" disabled={searching || !offset}
                    onClick={() => runSearch(Math.max(0, offset - maxResults))}>이전 결과</button>
                  <span aria-live="polite">{offset + 1}–{offset + matches.length}</span>
                  <button className="button" disabled={searching || result.next_offset == null}
                    onClick={() => runSearch(result.next_offset ?? 0)}>다음 결과</button>
                </div>
              )}
              <span className="border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-500" style={{ borderRadius: 999 }}>
                {copy.badge}
              </span>
            </div>

            {result ? (
              <div key={offset} className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-3">
                <div className="min-h-0 overflow-auto border border-slate-200" style={{ borderRadius: 8 }}>
                  <table className="w-full min-w-[880px] text-left text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-xs font-semibold uppercase tracking-normal text-slate-500">
                      <tr>
                        <th className="w-12 px-3 py-2">#</th>
                        <th className="px-3 py-2">문서</th>
                        <th className="w-36 px-3 py-2">위치</th>
                        <th className="w-48 px-3 py-2">{mode === "rag" ? "점수" : "키워드"}</th>
                        <th className="px-3 py-2">미리보기</th>
                      </tr>
                    </thead>
                    <tbody>
                      {matches.map((match, index) => (
                        <tr
                          key={matchKey(match, index)}
                          className={`cursor-pointer border-t border-slate-100 ${selectedIndex === index ? "bg-sky-50/70" : "hover:bg-slate-50"}`}
                          onClick={() => setSelectedIndex(index)}
                        >
                          <td className="px-3 py-2 text-xs tabular-nums text-slate-500">{index + 1}</td>
                          <td className="px-3 py-2">
                            <div className="max-w-72 truncate font-semibold text-slate-900" title={match.file_name}>{match.file_name}</div>
                            <div className="max-w-72 truncate text-xs text-slate-500" title={matchPath(match)}>{matchPath(match)}</div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">{matchLocation(match, mode)}</td>
                          <td className="px-3 py-2 text-xs text-slate-600">{matchEvidence(match, mode)}</td>
                          <td className="px-3 py-2">
                            <div className="line-clamp-2 max-w-xl break-words text-slate-700">{matchSnippet(match)}</div>
                          </td>
                        </tr>
                      ))}
                      {!matches.length ? (
                        <tr>
                          <td className="px-3 py-8 text-center text-sm text-slate-500" colSpan={5}>
                            선택한 문서에서 검색 결과가 없습니다.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>

                <ResultPreview match={selectedMatch} mode={mode} />
              </div>
            ) : (
              <div className="grid min-h-72 place-items-center border border-dashed border-slate-300 text-center text-sm text-slate-500" style={{ borderRadius: 8 }}>
                <div>
                  <Search className="mx-auto mb-3 text-slate-400" size={24} />
                  <div className="font-semibold text-slate-700">검색 조건을 입력하세요</div>
                  <div className="mt-1">RAG와 Grep 결과를 분리해서 비교할 수 있습니다.</div>
                </div>
              </div>
            )}
          </main>
        </div>
      </section>
    </div>
  );
}

function ResultPreview({ match, mode }: { match?: SearchMatch; mode: SearchMode }) {
  if (!match) {
    return (
      <div className="border border-dashed border-slate-300 p-4 text-sm text-slate-500" style={{ borderRadius: 8 }}>
        테이블에서 결과를 선택하면 상세 문맥이 표시됩니다.
      </div>
    );
  }
  return (
    <section className="min-w-0 border border-slate-200 bg-slate-50" style={{ borderRadius: 8 }}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-3 py-2">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <FileText size={15} className="shrink-0 text-slate-500" />
            <h4 className="truncate text-sm font-semibold text-slate-950">{match.file_name}</h4>
          </div>
          <div className="mt-1 truncate text-xs text-slate-500" title={matchPath(match)}>{matchPath(match)}</div>
        </div>
        <div className="shrink-0 text-right text-xs text-slate-500">
          <div>{matchLocation(match, mode)}</div>
          <div>{matchEvidence(match, mode)}</div>
        </div>
      </div>
      {matchedLines(match).length ? (
        <div className="border-b border-slate-200 px-3 py-2 text-xs text-slate-600">
          {matchedLines(match).map((line) => (
            <div key={`${line.line}-${line.text}`} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-2">
              <span className="tabular-nums text-slate-400">L{line.line}</span>
              <span className="truncate" title={line.text}>{line.text}</span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="max-h-[34vh] min-h-32 overflow-auto whitespace-pre-wrap break-words px-3 py-3 text-sm leading-6 text-slate-800">
        {matchSnippet(match)}
      </div>
    </section>
  );
}

function isGrepResult(result: SearchResult | null): result is GrepSearchResponse {
  return Boolean(result && "keywords" in result);
}

function matchKey(match: SearchMatch, index: number) {
  if ("start_line" in match) return `${match.prompt_asset_id}-${match.start_line}-${match.end_line}-${index}`;
  return `${match.prompt_asset_id}-${match.chunk_index}-${index}`;
}

function matchLocation(match: SearchMatch, mode: SearchMode) {
  if (mode === "grep" && "start_line" in match) {
    return match.start_line === match.end_line ? `L${match.start_line}` : `L${match.start_line}-${match.end_line}`;
  }
  if ("chunk_index" in match) return `chunk ${match.chunk_index + 1}`;
  return "-";
}

function matchEvidence(match: SearchMatch, mode: SearchMode) {
  if (mode === "grep" && "matched_keywords" in match) {
    const keywords = matchedKeywords(match);
    return keywords.length ? keywords.join(", ") : "-";
  }
  if ("score" in match) return `${Math.round(match.score * 100)}% · ${match.score.toFixed(4)}`;
  return "-";
}

function matchSnippet(match: SearchMatch) {
  if ("excerpt" in match) return match.excerpt;
  return match.content;
}

function matchPath(match: SearchMatch) {
  if ("file_path" in match) return match.file_path || "저장 경로 없음";
  return match.prompt_asset_id;
}

function matchedLines(match: SearchMatch) {
  return "matched_lines" in match && Array.isArray(match.matched_lines) ? match.matched_lines : [];
}

function matchedKeywords(match: SearchMatch) {
  return "matched_keywords" in match && Array.isArray(match.matched_keywords) ? match.matched_keywords : [];
}
