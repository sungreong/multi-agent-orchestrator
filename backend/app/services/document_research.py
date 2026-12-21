"""Bounded read-only operations on the current version's searchable text assets."""

from app.services.chat_document_history import HISTORY_FIELDS, HISTORY_OPERATIONS, document_history
from app.services.markdown_context_search_service import (
    MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA,
    _markdown_headings,
    _outside_code_block_mask,
    extract_markdown_keywords,
)

OPERATIONS = [
    "search",
    "list_documents",
    "list_headings",
    "read_document",
    "read_lines",
    "find_related",
    "verify_evidence",
    "compare_documents",
    *HISTORY_OPERATIONS,
]
RESEARCH_SCHEMA = {
    "type": "object",
    "properties": {
        **HISTORY_FIELDS,
        **MARKDOWN_CONTEXT_SEARCH_INPUT_SCHEMA["properties"],
        "operation": {"type": "string", "enum": OPERATIONS, "default": "search"},
        "prompt_asset_id": {
            "type": "string",
            "description": "ID from search/list. Required except search/list_documents.",
        },
        "prompt_asset_ids": {"type": "array", "items": {"type": "string"}},
        "other_asset_id": {
            "type": "string",
            "description": "Second document for compare_documents.",
        },
        "start_line": {"type": "integer", "minimum": 1},
        "end_line": {"type": "integer", "minimum": 1},
        "offset": {
            "type": "integer",
            "minimum": 0,
            "description": "Repeat same arguments with next_offset.",
        },
        "quote": {"type": "string", "description": "Exact substring for verify_evidence."},
    },
    "required": [],
}
PAGE = 6000


def _fail(error):
    return {"ok": False, "result": None, "error": error}


def _page(items, offset, size):
    end = offset + size
    return items[offset:end], end if end < len(items) else None


def _lines(service, asset):
    return service.read_text(asset).replace("\r\n", "\n").replace("\r", "\n").split("\n")


async def browse_documents(service, version_id, payload, user_id=None):
    op = payload["operation"]
    offset = payload.get("offset", 0)
    if op not in OPERATIONS or type(offset) is not int or offset < 0:
        return _fail("invalid_document_operation")
    assets = await service._load_markdown_assets(
        version_id, prompt_asset_ids=None, file_paths=None, root_dirs=None
    )
    if op in HISTORY_OPERATIONS:
        return await document_history(service.session, version_id, user_id, assets, payload)
    by_id = {doc.id: doc for doc in assets}
    result = {"search_type": op, "next_offset": None}
    response = {"ok": True, "result": result, "error": ""}
    if op == "list_documents":
        docs, result["next_offset"] = _page(assets, offset, 30)
        result["documents"] = [
            {"prompt_asset_id": doc.id, "file_name": doc.file_name, **doc.document_meta} for doc in docs
        ]
        return response
    asset = by_id.get(str(payload.get("prompt_asset_id", "")))
    if asset is None:
        return _fail("document_not_found")
    lines = _lines(service, asset)
    result.update(prompt_asset_id=asset.id, file_name=asset.file_name, total_lines=len(lines))
    if op == "list_headings":
        headings = _markdown_headings(lines, _outside_code_block_mask(lines))
        page, result["next_offset"] = _page(headings, offset, 40)
        result["headings"] = [
            {"line": h.line_number, "level": h.level, "title": h.title[:160]} for h in page
        ]
        return response
    if op == "find_related":
        text = "\n".join(lines)
        terms = payload.get("keywords") or extract_markdown_keywords(
            asset.file_name.rsplit(".", 1)[0]
        )
        if not isinstance(terms, list):
            return _fail("invalid_keywords")
        terms = [term for term in terms[:5] if isinstance(term, str) and term.strip()]
        related = []
        for doc in assets:
            if doc.id == asset.id:
                continue
            linked = doc.file_name in text or "[[" + doc.file_name.rsplit(".", 1)[0] + "]]" in text
            other = service.read_text(doc).casefold() if terms else ""
            labels = " ".join(doc.document_meta.get("keywords", [])).casefold()
            hits = [term for term in terms if term.casefold() in other or term.casefold() in labels]
            if linked or hits:
                related.append(
                    {
                        "prompt_asset_id": doc.id,
                        "file_name": doc.file_name,
                        "linked": linked,
                        "matched_keywords": hits,
                    }
                )
        related.sort(key=lambda d: (d["linked"], len(d["matched_keywords"])), reverse=True)
        result["documents"], result["next_offset"] = _page(related, offset, 20)
        return response
    if op == "compare_documents":
        other = by_id.get(str(payload.get("other_asset_id", "")))
        if not other:
            return _fail("document_not_found")
        from itertools import zip_longest

        diff = "\n".join(
            f"L{i}\n- {a or ''}\n+ {b or ''}"
            for i, (a, b) in enumerate(zip_longest(lines, _lines(service, other)), 1)
            if a != b
        )
        result["other_file_name"] = other.file_name
        result["diff"], result["next_offset"] = _page(diff, offset, PAGE)
        return response

    start, end = payload.get("start_line", 1), payload.get("end_line", len(lines))
    if op == "read_lines" and not {"start_line", "end_line"} <= payload.keys():
        return _fail("line_range_required")
    if type(start) is not int or type(end) is not int or not 1 <= start <= end <= len(lines):
        return _fail("invalid_line_range")
    text = "\n".join(lines[start - 1 : end])
    quote = payload.get("quote")
    if op == "verify_evidence":
        if not isinstance(quote, str) or not quote.strip() or len(quote) > 1000:
            return _fail("invalid_quote")
        offset = text.find(quote)
        result["verified"] = offset >= 0
        if offset < 0:
            result["matches"] = []
            return response
        excerpt = quote
    else:
        excerpt, result["next_offset"] = _page(text, offset, PAGE)
    line = start + text.count("\n", 0, offset)
    result["matches"] = [
        {
            "prompt_asset_id": asset.id,
            "file_name": asset.file_name,
            "start_line": line,
            "end_line": line + excerpt.count("\n"),
            "excerpt": excerpt,
            "content_truncated": result["next_offset"] is not None,
            "matched_keywords": [quote] if op == "verify_evidence" else [],
            "matched_lines": [{"line": line, "text": quote}] if op == "verify_evidence" else [],
        }
    ]
    return response


def document_settings(version):
    assets = [asset for asset in version.prompt_assets if asset.usage_mode == "rag"]
    return {
        "search_mode": (version.runtime_config_json or {}).get("search_mode", "auto"),
        "has_rag_documents": bool(assets),
        "document_revision": "|".join(f"{a.id}:{a.checksum}:{a.sort_order}:{a.document_meta.get('modified_at', '')}" for a in assets),
    }
