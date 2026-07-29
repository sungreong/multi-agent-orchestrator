from __future__ import annotations

import re

from app.services.markdown_context_search_service import extract_markdown_keywords
from app.services.search_query_rewriter import rewrite_search_query


def grep_keywords(query: str) -> list[str]:
    explicit = [item.strip() for item in re.split(r"[\n,]+", query) if item.strip()]
    if len(explicit) > 1:
        return explicit[:10]
    extracted = rewrite_search_query(query, max_keywords=10).keywords
    if not extracted:
        extracted = extract_markdown_keywords(query, max_keywords=10)
    return extracted or [query.strip()]
