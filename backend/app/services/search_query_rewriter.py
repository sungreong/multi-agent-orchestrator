from __future__ import annotations

import re
from dataclasses import dataclass


QUERY_STOPWORDS = {
    "가능",
    "가능해",
    "관련",
    "근거",
    "내용",
    "대해서",
    "문서",
    "뭐야",
    "무엇",
    "부탁",
    "설명",
    "알려",
    "알려줘",
    "어떤",
    "어떻게",
    "요약",
    "위해",
    "의미",
    "이유",
    "정리",
    "조회",
    "질문",
    "찾아",
    "찾아줘",
    "확인",
    "해주세요",
}
QUESTION_WORDS = {
    "누가",
    "누구",
    "누구야",
    "뭔가요",
    "어디",
    "언제",
    "왜",
    "얼마",
    "있나",
    "있나요",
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
    "해줘",
    "줘",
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
class SearchQueryRewrite:
    original_query: str
    rag_query: str
    keywords: list[str]


def rewrite_search_query(text: str, *, max_keywords: int = 5, max_query_terms: int = 12) -> SearchQueryRewrite:
    original_query = str(text or "").strip()
    explicit_terms = _explicit_terms(original_query)
    tokens = _token_terms(original_query)
    phrase_terms = _phrase_terms(tokens)
    keywords = _dedupe([*explicit_terms, *phrase_terms, *tokens], max_items=max_keywords)
    query_terms = _dedupe([*explicit_terms, *tokens], max_items=max_query_terms)
    return SearchQueryRewrite(
        original_query=original_query,
        rag_query=" ".join(query_terms) or original_query,
        keywords=keywords or ([original_query] if original_query else []),
    )


def rewrite_rag_query(text: str) -> str:
    return rewrite_search_query(text).rag_query


def rewrite_grep_keywords(text: str, *, max_keywords: int = 5) -> list[str]:
    return rewrite_search_query(text, max_keywords=max_keywords).keywords


def _explicit_terms(text: str) -> list[str]:
    terms = [item.strip() for item in re.findall(r"[\"'`“”‘’]([^\"'`“”‘’]{2,60})", text)]
    split_terms = [item.strip() for item in re.split(r"[\n,]+", text) if item.strip()]
    if len(split_terms) > 1:
        terms.extend(split_terms)
    return [_normalize_term(item) for item in terms if _normalize_term(item)]


def _token_terms(text: str) -> list[str]:
    raw_tokens = re.findall(r"[A-Za-z0-9_./:-]{2,}|[가-힣A-Za-z0-9_]{2,}", text)
    return [_normalize_term(token) for token in raw_tokens if _normalize_term(token)]


def _phrase_terms(tokens: list[str]) -> list[str]:
    phrases: list[str] = []
    for left, right in zip(tokens, tokens[1:], strict=False):
        if _is_code_like(left) or _is_code_like(right):
            continue
        if len(left) + len(right) > 28:
            continue
        phrases.append(f"{left} {right}")
    return phrases


def _normalize_term(raw_term: str) -> str:
    term = str(raw_term or "").strip()
    term = re.sub(r"\s+", " ", term)
    term = term.strip(".,!?;:()[]{}<>\"'`“”‘’")
    if len(term) > 60:
        return ""
    if len(term) > 2 and re.fullmatch(r"[가-힣]+", term):
        for suffix in KOREAN_SUFFIXES:
            if term.endswith(suffix) and len(term) - len(suffix) >= 2:
                term = term[: -len(suffix)]
                break
    if len(term) < 2:
        return ""
    lowered = term.lower()
    if lowered in QUERY_STOPWORDS or lowered in QUESTION_WORDS:
        return ""
    return term


def _dedupe(items: list[str], *, max_items: int) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for item in items:
        key = item.lower()
        if not item or key in seen:
            continue
        result.append(item)
        seen.add(key)
        if len(result) >= max_items:
            break
    return result


def _is_code_like(value: str) -> bool:
    return bool(re.search(r"[A-Z0-9_./:-]", value))
