"""Read-only history for one searchable document in the executing agent."""

from datetime import UTC, date, datetime, timedelta, timezone
from difflib import unified_diff

from sqlalchemy import select

from app.core.errors import ApiError
from app.models.agent import Agent, AgentVersion, DocumentRevision, PromptAsset, PublishRequest
from app.models.audit import AuditLog
from app.models.user import User
from app.services.document_revisions import document_key, original_text

KST = timezone(timedelta(hours=9))
HISTORY_OPERATIONS = (
    "list_document_versions",
    "read_document_version",
    "compare_document_versions",
    "search_document_history",
    "get_document_at_date",
)
HISTORY_FIELDS = {
    "version": {
        "type": "integer",
        "minimum": 1,
        "description": "Document vN to read or compare TO, default latest.",
    },
    "from_version": {
        "type": "integer",
        "minimum": 1,
        "description": "Document vN to compare FROM, default prior accessible version.",
    },
    "as_of": {
        "type": "string",
        "description": "YYYY-MM-DD KST for get_document_at_date or comparison FROM a published date.",
    },
    "history_query": {
        "type": "string",
        "description": "Words in version, tag, date, keywords, or accessible notes and reasons.",
    },
}
PAGE = 5500


def _kst(value):
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(KST)


def _fail(message):
    return {"ok": False, "result": None, "error": message}


async def _timeline(session, version, asset, private):
    r = DocumentRevision
    records = (
        await session.scalars(select(r).where(r.agent_id == version.agent_id).order_by(r.id))
    ).all()
    name = document_key(asset.file_name)
    registered = asset.document_meta.get("registered_at")
    numbered = {}
    keys = {}
    number = 0
    for row in records:
        if document_key(row.file_name) != name:
            continue
        number += 1
        if row.usage_mode != "rag" or row.action == "deleted":
            continue
        if row.document_meta.get("registered_at") != registered:
            continue
        numbered[number] = row
        keys[(row.checksum, row.document_meta.get("modified_at"))] = number

    releases = (
        await session.execute(
            select(PublishRequest.reviewed_at, AgentVersion.id, PromptAsset)
            .join(AgentVersion, PublishRequest.agent_version_id == AgentVersion.id)
            .outerjoin(
                PromptAsset,
                (PromptAsset.agent_version_id == AgentVersion.id)
                & (PromptAsset.file_name == asset.file_name)
                & (PromptAsset.usage_mode == "rag"),
            )
            .where(
                AgentVersion.agent_id == version.agent_id,
                PublishRequest.agent_id == version.agent_id,
                PublishRequest.status == "approved",
                PublishRequest.reviewed_at.is_not(None),
                AgentVersion.lifecycle_status == "published",
            )
            .order_by(PublishRequest.reviewed_at, AgentVersion.version_number)
        )
    ).all()
    published = {}
    events = []
    accessible = dict(numbered) if private else {}
    reached_anchor = False
    for when, release_id, doc in releases:
        if reached_anchor:
            # A pinned older run must not attribute a later date to the old snapshot.
            events.append((_kst(when), None))
            continue
        n = None
        if doc and doc.document_meta.get("registered_at") == registered:
            n = keys.get((doc.checksum, doc.document_meta.get("modified_at")))
            if n:
                published.setdefault(n, _kst(when).isoformat())
                if not private:
                    accessible[n] = doc
        events.append((_kst(when), n))
        if not private and release_id == version.id:
            reached_anchor = True
    if not private and not reached_anchor:
        return {}, {}, []
    return accessible, published, events


async def _active_at(session, agent_id, events, day):
    if day > datetime.now(KST).date():
        return None
    last = next(((when, n) for when, n in reversed(events) if when.date() <= day), None)
    if not last or not last[1]:
        return None
    end = datetime.combine(day, datetime.max.time(), tzinfo=KST).astimezone(UTC)
    state = await session.scalar(
        select(AuditLog.action)
        .where(
            AuditLog.entity_type == "agent",
            AuditLog.entity_id == agent_id,
            AuditLog.action.in_(["agent.disabled", "agent.reactivated"]),
            AuditLog.created_at >= last[0].astimezone(UTC),
            AuditLog.created_at <= end,
        )
        .order_by(AuditLog.created_at.desc())
        .limit(1)
    )
    return None if state == "agent.disabled" else last[1]


async def document_history(session, version_id, user_id, assets, payload):
    actor = await session.get(User, user_id) if user_id else None
    version = await session.get(AgentVersion, version_id)
    if not actor or actor.status != "active" or not version:
        return _fail("history_not_available")
    agent = await session.get(Agent, version.agent_id)
    private = version.lifecycle_status == "draft" and (
        actor.id == agent.owner_user_id or actor.role == "admin"
    )
    if not (private and agent.status != "archived") and not (
        version.lifecycle_status == "published"
        and agent.visibility == "official"
        and agent.status == "published"
    ):
        return _fail("history_not_available")
    chosen = payload.get("prompt_asset_id")
    asset = next((doc for doc in assets if doc.id == chosen), None)
    if not chosen and len(assets) == 1:
        asset = assets[0]
    if not asset:
        return _fail("select_document_with_list_documents")
    op = payload["operation"]
    offset = payload.get("offset", 0)
    for key in ("version", "from_version"):
        if key in payload and (type(payload[key]) is not int or payload[key] <= 0):
            return _fail("invalid_document_version")
    available, published, events = await _timeline(session, version, asset, private)
    if not available:
        return _fail("no_accessible_history")

    def info(n):
        row = available[n]
        meta = row.document_meta
        result = {
            "version": n,
            "version_tag": meta.get("version_tag", ""),
            "keywords": meta.get("keywords", []),
            "published_at": published.get(n),
        }
        if private:
            result.update(
                note=row.note,
                reason=meta.get("change", {}).get("reason", ""),
                recorded_at=_kst(row.created_at).isoformat(),
            )
        return result

    def label(n):
        meta = info(n)
        tag = meta["version_tag"]
        return f"v{n}" + (f" · {tag}" if tag else "")

    result = {
        "search_type": op,
        "file_name": asset.file_name,
        "scope": "draft_history" if private else "published",
        "next_offset": None,
    }
    dated = None
    if "as_of" in payload and (
        op not in {"get_document_at_date", "compare_document_versions"} or "from_version" in payload
    ):
        return _fail("invalid_as_of_date")
    if op == "get_document_at_date" or "as_of" in payload:
        try:
            day = date.fromisoformat(payload["as_of"])
        except (KeyError, TypeError, ValueError):
            return _fail("invalid_as_of_date")
        dated = await _active_at(session, agent.id, events, day)
        if dated not in available:
            return _fail("no_publication_at_date")
        result["as_of"] = day.isoformat()
    target = payload.get("version", max(available))
    if op == "get_document_at_date":
        target = dated
    if target not in available:
        return _fail("document_version_unavailable")
    if op in ("list_document_versions", "search_document_history"):
        terms = str(payload.get("history_query", "")).casefold().split()
        if op == "search_document_history" and not terms:
            return _fail("history_query_required")
        versions = []
        for n in sorted(available, reverse=True):
            meta = info(n)
            searchable = " ".join(
                [
                    label(n),
                    *meta["keywords"],
                    meta.get("reason", ""),
                    meta.get("note", ""),
                    meta.get("recorded_at", ""),
                    meta.get("published_at") or "",
                ]
            ).casefold()
            if all(t in searchable for t in terms):
                versions.append(meta)
        page = versions[offset : offset + 5]
        result["versions"] = page
        if offset + len(page) < len(versions):
            result["next_offset"] = offset + len(page)
        excerpt = "\n".join(
            " · ".join(
                filter(
                    None,
                    [
                        label(item["version"]),
                        item.get("published_at") or item.get("recorded_at"),
                        item.get("note"),
                        item.get("reason"),
                    ],
                )
            )
            for item in page
        )
    else:
        result["target"] = info(target)
        try:
            text = original_text(available[target])
            if op == "compare_document_versions":
                start = dated or payload.get(
                    "from_version", max((n for n in available if n < target), default=None)
                )
                if start not in available:
                    return _fail("comparison_version_unavailable")
                old = original_text(available[start])
                identical = old == text
                result["source"] = info(start)
                text = "\n".join(
                    unified_diff(
                        old.splitlines(),
                        text.splitlines(),
                        fromfile=label(start),
                        tofile=label(target),
                        n=2,
                        lineterm="",
                    )
                )
                if not text:
                    text = "본문 변경 없음" if identical else "줄바꿈 형식만 변경"
                result["diff"] = text[offset : offset + PAGE]
                heading = label(start) + " → " + label(target)
            else:
                heading = label(target)
        except ApiError:
            return _fail("document_source_unavailable")
        if offset + PAGE < len(text):
            result["next_offset"] = offset + PAGE
        excerpt = heading + "\n" + text[offset : offset + PAGE]
        if result["target"].get("note"):
            excerpt += "\n변경 내용 · " + result["target"]["note"]
        if result["target"].get("reason"):
            excerpt += "\n변경 이유 · " + result["target"]["reason"]
    result["matches"] = (
        [
            {
                "prompt_asset_id": asset.id,
                "file_name": asset.file_name,
                "heading_path": [
                    "초안 이력" if private else "배포 이력",
                    heading if "target" in result else "버전 목록",
                ],
                "matched_keywords": ["버전 비교" if "diff" in result else "버전 이력"],
                "chunk_index": offset,
                "content_truncated": result["next_offset"] is not None,
                "excerpt": excerpt,
            }
        ]
        if excerpt
        else []
    )
    return {"ok": True, "result": result, "error": ""}
