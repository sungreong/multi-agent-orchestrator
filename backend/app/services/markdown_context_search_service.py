from __future__ import annotations

import re
from collections import deque
from collections.abc import Iterator
from contextvars import ContextVar
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.models.agent import PromptAsset
from app.services.prompt_file_service import PromptFileService
from app.services.system_settings_service import SystemSettingsService

MARKDOWN_CONTEXT_SEARCH_TOOL_SCHEMA = {
    "name": "markdown_context_search",
    "description": (
        "Search attached agent Markdown RAG documents for short keywords and return nearby "
        "context with file path, line numbers, heading path, matched lines, and excerpt. "
        "Use this when the user asks about information that may exist in local Markdown notes. "
        "Do not pass a full natural-language question as a keyword; extract 1 to 5 short terms "
        "or phrases."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "keywords": {
                "type": "array",
                "items": {"type": "string"},
                "minItems": 1,
                "maxItems": 5,
                "description": "Short exact keywords or phrases to search for, not a full question.",
            },
            "file_paths": {
                "type": "array",
                "items": {"type": "string"},
                "description": (
                    "Optional Markdown asset file names or stored asset paths scoped to this agent."
                ),
            },
            "root_dirs": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional stored asset path prefixes scoped to this agent.",
            },
            "context_mode": {
                "type": "string",
                "enum": ["lines", "paragraph", "section"],
                "default": "section",
                "description": "How much context to return around each match.",
            },
            "match_mode": {
                "type": "string",
                "enum": ["any", "all"],
                "default": "any",
                "description": (
                    "any returns blocks containing at least one keyword. "
                    "all returns blocks containing every keyword."
                ),
            },
            "context_lines": {
                "type": "integer",
                "default": 4,
                "minimum": 0,
                "maximum": 30,
            },
            "max_section_lines": {
                "type": "integer",
                "default": 80,
                "minimum": 10,
                "maximum": 300,
            },
            "max_results": {
                "type": "integer",
                "default": 8,
                "minimum": 1,
                "maximum": 20,
            },
            "max_chars_per_result": {
                "type": "integer",
                "default": 2500,
                "minimum": 500,
                "maximum": 12000,
            },
            "ignore_case": {
                "type": "boolean",
                "default": True,
            },
            "ignore_code_blocks": {
                "type": "boolean",
                "default": True,
            },
        },
        "required": ["keywords"],
        "additionalProperties": False,
    },
}
MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA = MARKDOWN_CONTEXT_SEARCH_TOOL_SCHEMA["parameters"]

VALID_CONTEXT_MODES = {"lines", "paragraph", "section"}
VALID_MATCH_MODES = {"any", "all"}
MARKDOWN_FILE_TYPES = {"md", "markdown", "txt", "text"}
KEYWORD_STOPWORDS = {
    "가능",
    "가능해",
    "관련",
    "내용",
    "문서",
    "무엇",
    "뭐야",
    "알려줘",
    "어떻게",
    "조회",
    "찾아줘",
    "해주세요",
}
KOREAN_SUFFIXES = (
    "으로부터",
    "이라고",
    "이라는",
    "인가요",
    "까지",
    "부터",
    "에게",
    "에서",
    "으로",
    "라고",
    "이나",
    "나요",
    "세요",
    "은",
    "는",
    "이",
    "가",
    "을",
    "를",
    "의",
    "에",
    "로",
    "와",
    "과",
    "도",
    "만",
)


@dataclass(frozen=True)
class MarkdownContextSearchResult:
    prompt_asset_id: str
    file_name: str
    file_path: str
    start_line: int
    end_line: int
    heading_path: list[str]
    matched_lines: list[dict[str, str | int]]
    matched_keywords: list[str]
    excerpt: str


@dataclass(frozen=True)
class _Heading:
    line_number: int
    level: int
    title: str
    path: list[str]


document_text_cache: ContextVar[dict | None] = ContextVar("document_text_cache", default=None)


class MarkdownContextSearchService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.files = PromptFileService()
        self.next_offset: int | None = None

    def read_text(self, asset: PromptAsset) -> str:
        cache = document_text_cache.get()
        if cache is None:
            return self.files.read_prompt_asset(asset)
        key = (asset.agent_version_id, asset.id, asset.checksum)
        if key not in cache:
            cache[key] = self.files.read_prompt_asset(asset)
        return cache[key]

    async def search(
        self,
        agent_version_id: str,
        keywords: list[str],
        *,
        prompt_asset_ids: list[str] | None = None,
        file_paths: list[str] | None = None,
        root_dirs: list[str] | None = None,
        context_mode: str = "section",
        match_mode: str = "any",
        context_lines: int = 4,
        max_section_lines: int = 80,
        offset: int = 0,
        max_results: int = 8,
        max_chars_per_result: int = 2500,
        ignore_case: bool = True,
        ignore_code_blocks: bool = True,
    ) -> list[MarkdownContextSearchResult]:
        self.next_offset = None
        normalized_keywords = normalize_markdown_keywords(keywords)
        if not normalized_keywords:
            return []
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        if prompt_asset_ids and len(prompt_asset_ids) > runtime_settings.rag_search_max_asset_filters:
            raise ApiError(
                "rag_filter_limit_exceeded",
                "RAG document filter count exceeds admin policy",
            )
        options = {
            "context_mode": context_mode if context_mode in VALID_CONTEXT_MODES else "section",
            "match_mode": match_mode if match_mode in VALID_MATCH_MODES else "any",
            "context_lines": _clamp(context_lines, 0, 30),
            "max_section_lines": _clamp(max_section_lines, 10, 300),
            "max_results": _clamp(max_results, 1, 20),
            "max_chars_per_result": _clamp(max_chars_per_result, 500, 12000),
            "ignore_case": ignore_case,
            "ignore_code_blocks": ignore_code_blocks,
        }
        streams = deque(
            self._search_asset(asset, normalized_keywords, options)
            for asset in await self._load_markdown_assets(
                agent_version_id, prompt_asset_ids=prompt_asset_ids, file_paths=file_paths, root_dirs=root_dirs,
            )
        )
        results = []
        skipped = 0
        while streams:
            stream = streams.popleft()
            item = next(stream, None)
            if item is None:
                continue
            streams.append(stream)
            if skipped < offset:
                skipped += 1
            elif len(results) == options["max_results"]:
                self.next_offset = skipped + len(results)
                break
            else:
                results.append(item)
        return results

    async def _load_markdown_assets(
        self,
        agent_version_id: str,
        *,
        prompt_asset_ids: list[str] | None,
        file_paths: list[str] | None,
        root_dirs: list[str] | None,
    ) -> list[PromptAsset]:
        filters = [
            PromptAsset.agent_version_id == agent_version_id,
            PromptAsset.usage_mode == "rag",
            PromptAsset.file_type.in_(MARKDOWN_FILE_TYPES),
        ]
        if prompt_asset_ids:
            filters.append(PromptAsset.id.in_(prompt_asset_ids))
        assets = list(
            (
                await self.session.scalars(
                    select(PromptAsset).where(*filters).order_by(PromptAsset.sort_order, PromptAsset.id)
                )
            ).all()
        )
        return [
            asset
            for asset in assets
            if _asset_in_scope(asset, file_paths=file_paths, root_dirs=root_dirs)
        ]

    def _search_asset(
        self,
        asset: PromptAsset,
        keywords: list[str],
        options: dict,
    ) -> Iterator[MarkdownContextSearchResult]:
        content = self.read_text(asset)
        lines = content.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        outside_code = _outside_code_block_mask(lines)
        searchable_lines = _searchable_lines(lines, outside_code, options["ignore_code_blocks"])
        headings = _markdown_headings(lines, outside_code)
        candidate_lines = [
            line_number
            for line_number, line in enumerate(searchable_lines, start=1)
            if _contains_any(line, keywords, options["ignore_case"])
        ]
        seen_ranges: set[tuple[int, int]] = set()
        for line_number in candidate_lines:
            start_line, end_line = _context_range(
                line_number,
                lines,
                headings,
                context_mode=options["context_mode"],
                context_lines=options["context_lines"],
                max_section_lines=options["max_section_lines"],
            )
            block_text = "\n".join(searchable_lines[start_line - 1:end_line])
            if options["match_mode"] == "all" and not _contains_all(
                block_text,
                keywords,
                options["ignore_case"],
            ):
                continue
            range_key = (start_line, end_line)
            if range_key in seen_ranges:
                continue
            seen_ranges.add(range_key)
            matched_lines = _matched_lines(
                lines,
                searchable_lines,
                start_line,
                end_line,
                keywords,
                options["ignore_case"],
            )
            yield MarkdownContextSearchResult(
                prompt_asset_id=asset.id,
                file_name=asset.file_name,
                file_path=asset.content_path,
                start_line=start_line,
                end_line=end_line,
                heading_path=_heading_path_for_line(headings, line_number),
                matched_lines=matched_lines,
                matched_keywords=_matched_keywords(block_text, keywords, options["ignore_case"]),
                excerpt=_truncate_excerpt(
                    "\n".join(lines[start_line - 1:end_line]), options["max_chars_per_result"],
                ),
            )


def format_markdown_context_results(results: list[MarkdownContextSearchResult]) -> dict:
    return {
        "search_type": "keyword_grep",
        "matches": [
            {
                "prompt_asset_id": item.prompt_asset_id,
                "file_name": item.file_name,
                "file_path": item.file_path,
                "start_line": item.start_line,
                "end_line": item.end_line,
                "heading_path": item.heading_path,
                "matched_lines": item.matched_lines,
                "matched_keywords": item.matched_keywords,
                "excerpt": item.excerpt,
            }
            for item in results
        ],
    }


def extract_markdown_keywords(text: str, *, max_keywords: int = 5) -> list[str]:
    candidates: list[str] = []
    for phrase in re.findall(r"[\"'`“”‘’]([^\"'`“”‘’]{2,60})[\"'`“”‘’]", text):
        candidates.append(phrase.strip())
    candidates.extend(re.findall(r"[A-Za-z0-9_./:-]{3,}", text))
    candidates.extend(re.findall(r"[가-힣A-Za-z0-9_]{2,}", text))
    return normalize_markdown_keywords(candidates, max_keywords=max_keywords)


def normalize_markdown_keywords(keywords: list[str], *, max_keywords: int = 5) -> list[str]:
    normalized: list[str] = []
    seen: set[str] = set()
    for raw_keyword in keywords:
        keyword = _normalize_keyword(raw_keyword)
        if not keyword:
            continue
        dedupe_key = keyword.lower()
        if dedupe_key in seen:
            continue
        normalized.append(keyword)
        seen.add(dedupe_key)
        if len(normalized) >= max_keywords:
            break
    return normalized


def _normalize_keyword(raw_keyword: str) -> str:
    keyword = str(raw_keyword or "").strip()
    keyword = re.sub(r"\s+", " ", keyword)
    keyword = keyword.strip(".,!?;:()[]{}<>\"'`“”‘’")
    if len(keyword) > 60:
        return ""
    if len(keyword) > 2 and re.fullmatch(r"[가-힣]+", keyword):
        for suffix in KOREAN_SUFFIXES:
            if keyword.endswith(suffix) and len(keyword) - len(suffix) >= 2:
                keyword = keyword[: -len(suffix)]
                break
    if len(keyword) < 2 or keyword.lower() in KEYWORD_STOPWORDS:
        return ""
    return keyword


def _asset_in_scope(
    asset: PromptAsset,
    *,
    file_paths: list[str] | None,
    root_dirs: list[str] | None,
) -> bool:
    if file_paths:
        allowed_paths = {_normalize_path(item) for item in file_paths if item}
        asset_paths = {
            _normalize_path(asset.file_name),
            _normalize_path(asset.content_path),
            _normalize_path(asset.content_path.rsplit("/", 1)[-1]),
        }
        if not allowed_paths.intersection(asset_paths):
            return False
    if root_dirs:
        prefixes = [_normalize_path(item).rstrip("/") for item in root_dirs if item]
        asset_path = _normalize_path(asset.content_path)
        if prefixes and not any(asset_path.startswith(prefix + "/") for prefix in prefixes):
            return False
    return True


def _normalize_path(value: str) -> str:
    return str(value).replace("\\", "/").strip().lstrip("./").lower()


def _outside_code_block_mask(lines: list[str]) -> list[bool]:
    outside: list[bool] = []
    in_fence = False
    fence_marker = ""
    for line in lines:
        stripped = line.lstrip()
        marker = stripped[:3]
        is_fence = marker in {"```", "~~~"}
        outside.append(not in_fence and not is_fence)
        if is_fence and not in_fence:
            in_fence = True
            fence_marker = marker
        elif is_fence and marker == fence_marker:
            in_fence = False
            fence_marker = ""
    return outside


def _searchable_lines(
    lines: list[str],
    outside_code: list[bool],
    ignore_code_blocks: bool,
) -> list[str]:
    if not ignore_code_blocks:
        return list(lines)
    return [line if outside_code[index] else "" for index, line in enumerate(lines)]


def _markdown_headings(lines: list[str], outside_code: list[bool]) -> list[_Heading]:
    stack: list[tuple[int, str]] = []
    headings: list[_Heading] = []
    for index, line in enumerate(lines):
        if not outside_code[index]:
            continue
        match = re.match(r"^(#{1,6})\s+(.+?)\s*$", line)
        if match is None:
            continue
        level = len(match.group(1))
        title = match.group(2).strip().rstrip("#").strip()
        stack = [item for item in stack if item[0] < level]
        stack.append((level, title))
        headings.append(
            _Heading(
                line_number=index + 1,
                level=level,
                title=title,
                path=[item[1] for item in stack],
            )
        )
    return headings


def _context_range(
    line_number: int,
    lines: list[str],
    headings: list[_Heading],
    *,
    context_mode: str,
    context_lines: int,
    max_section_lines: int,
) -> tuple[int, int]:
    if context_mode == "paragraph":
        start_line, end_line = _paragraph_range(line_number, lines)
        return (
            max(1, start_line - context_lines),
            min(len(lines), end_line + context_lines),
        )
    if context_mode == "section":
        return _section_range(line_number, lines, headings, max_section_lines)
    return (
        max(1, line_number - context_lines),
        min(len(lines), line_number + context_lines),
    )


def _paragraph_range(line_number: int, lines: list[str]) -> tuple[int, int]:
    start_line = line_number
    while start_line > 1 and lines[start_line - 2].strip():
        start_line -= 1
    end_line = line_number
    while end_line < len(lines) and lines[end_line].strip():
        end_line += 1
    return start_line, end_line


def _section_range(
    line_number: int,
    lines: list[str],
    headings: list[_Heading],
    max_section_lines: int,
) -> tuple[int, int]:
    heading = _heading_for_line(headings, line_number)
    if heading is None:
        return _paragraph_range(line_number, lines)
    start_line = heading.line_number
    end_line = len(lines)
    for next_heading in headings:
        if next_heading.line_number <= start_line:
            continue
        if next_heading.level <= heading.level:
            end_line = next_heading.line_number - 1
            break
    if end_line - start_line + 1 <= max_section_lines:
        return start_line, end_line
    window_start = max(start_line, line_number - 4)
    window_end = min(end_line, window_start + max_section_lines - 1)
    if line_number > window_end:
        window_end = min(end_line, line_number + 4)
        window_start = max(start_line, window_end - max_section_lines + 1)
    return window_start, window_end


def _heading_for_line(headings: list[_Heading], line_number: int) -> _Heading | None:
    current = None
    for heading in headings:
        if heading.line_number > line_number:
            break
        current = heading
    return current


def _heading_path_for_line(headings: list[_Heading], line_number: int) -> list[str]:
    heading = _heading_for_line(headings, line_number)
    return list(heading.path) if heading is not None else []


def _matched_lines(
    lines: list[str],
    searchable_lines: list[str],
    start_line: int,
    end_line: int,
    keywords: list[str],
    ignore_case: bool,
) -> list[dict[str, str | int]]:
    matches = []
    for line_number in range(start_line, end_line + 1):
        searchable = searchable_lines[line_number - 1]
        if _contains_any(searchable, keywords, ignore_case):
            matches.append({"line": line_number, "text": lines[line_number - 1].strip()[:500]})
            if len(matches) == 12:
                break
    return matches


def _matched_keywords(text: str, keywords: list[str], ignore_case: bool) -> list[str]:
    haystack = text.lower() if ignore_case else text
    return [
        keyword
        for keyword in keywords
        if (keyword.lower() if ignore_case else keyword) in haystack
    ]


def _contains_any(text: str, keywords: list[str], ignore_case: bool) -> bool:
    haystack = text.lower() if ignore_case else text
    return any((keyword.lower() if ignore_case else keyword) in haystack for keyword in keywords)


def _contains_all(text: str, keywords: list[str], ignore_case: bool) -> bool:
    haystack = text.lower() if ignore_case else text
    return all((keyword.lower() if ignore_case else keyword) in haystack for keyword in keywords)


def _truncate_excerpt(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    return f"{text[:max_chars].rstrip()}...[truncated]"


def _clamp(value: int, minimum: int, maximum: int) -> int:
    return max(minimum, min(maximum, int(value)))
