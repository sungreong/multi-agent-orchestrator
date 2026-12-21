from __future__ import annotations

import hashlib
import math
import re
from dataclasses import dataclass

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.models.agent import PromptAsset
from app.models.knowledge import AgentKnowledgeChunk, RAG_EMBEDDING_DIMENSIONS
from app.models.model_profile import ModelProfile
from app.services.model_profile_service import ModelProfileService
from app.services.prompt_file_service import PromptFileService
from app.services.system_settings_service import SystemSettingsService


RAG_SEARCH_TOP_K_MIN = 1
RAG_SEARCH_TOP_K_MAX = 20


@dataclass(frozen=True)
class RagSearchResult:
    prompt_asset_id: str
    file_name: str
    chunk_index: int
    score: float
    content: str


@dataclass(frozen=True)
class RagAssetHealth:
    prompt_asset_id: str
    file_name: str
    usage_mode: str
    status: str  # fresh | missing | stale | outdated | orphaned | error
    reasons: list[str]
    stored_chunks: int
    expected_chunks: int
    source_missing: bool


class RagIndexService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def index_asset(self, asset: PromptAsset) -> int:
        if asset.usage_mode != "rag":
            await self.delete_asset_index(asset.id)
            return 0
        embedding_profile = await ModelProfileService(self.session).get_active_profile("embedding")
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        chunks = self._chunks_for_asset(asset, runtime_settings, embedding_profile)
        await self._require_version_chunk_budget(asset, chunks, runtime_settings)
        await self.delete_asset_index(asset.id)
        self._insert_chunks(asset, chunks, embedding_profile)
        return len(chunks)

    async def rebuild_version(self, agent_version_id: str) -> int:
        embedding_profile = await ModelProfileService(self.session).get_active_profile("embedding")
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        assets = list(
            (
                await self.session.scalars(
                    select(PromptAsset)
                    .where(PromptAsset.agent_version_id == agent_version_id)
                    .order_by(PromptAsset.sort_order)
                )
            ).all()
        )
        plans = [
            (asset, self._chunks_for_asset(asset, runtime_settings, embedding_profile))
            for asset in assets
            if asset.usage_mode == "rag"
        ]
        total = sum(len(chunks) for _asset, chunks in plans)
        if total > runtime_settings.rag_max_chunks_per_version:
            raise ApiError("rag_chunk_limit_exceeded", "RAG chunk count exceeds version admin policy")
        await self.session.execute(
            delete(AgentKnowledgeChunk).where(
                AgentKnowledgeChunk.agent_version_id == agent_version_id
            )
        )
        for asset, chunks in plans:
            self._insert_chunks(asset, chunks, embedding_profile)
        return total

    async def inspect_version(self, agent_version_id: str) -> list[RagAssetHealth]:
        """읽기 전용: 현재 소스/청킹 설정 대비 저장된 청크의 최신성을 점검한다."""
        embedding_profile = await ModelProfileService(self.session).get_active_profile("embedding")
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        assets = list(
            (
                await self.session.scalars(
                    select(PromptAsset)
                    .where(PromptAsset.agent_version_id == agent_version_id)
                    .order_by(PromptAsset.sort_order)
                )
            ).all()
        )
        stored_rows = list(
            (
                await self.session.scalars(
                    select(AgentKnowledgeChunk)
                    .where(AgentKnowledgeChunk.agent_version_id == agent_version_id)
                    .order_by(AgentKnowledgeChunk.prompt_asset_id, AgentKnowledgeChunk.chunk_index)
                )
            ).all()
        )
        stored_by_asset: dict[str, list[AgentKnowledgeChunk]] = {}
        for row in stored_rows:
            stored_by_asset.setdefault(row.prompt_asset_id, []).append(row)
        return [
            self._inspect_asset(asset, stored_by_asset.get(asset.id, []), runtime_settings, embedding_profile)
            for asset in assets
            if asset.usage_mode == "rag" or asset.id in stored_by_asset
        ]

    def _inspect_asset(
        self,
        asset: PromptAsset,
        stored: list[AgentKnowledgeChunk],
        runtime_settings,
        embedding_profile: ModelProfile | None,
    ) -> RagAssetHealth:
        def result(status: str, reasons: list[str], expected: int = 0, source_missing: bool = False):
            return RagAssetHealth(
                prompt_asset_id=asset.id,
                file_name=asset.file_name,
                usage_mode=asset.usage_mode,
                status=status,
                reasons=reasons,
                stored_chunks=len(stored),
                expected_chunks=expected,
                source_missing=source_missing,
            )

        if asset.usage_mode != "rag":
            return result("orphaned", ["non_rag_asset_has_chunks"])
        source_missing = self._source_file_missing(asset)
        try:
            expected = self._chunks_for_asset(asset, runtime_settings, embedding_profile)
        except ApiError:
            return result("error", ["chunk_limit_exceeded"], source_missing=source_missing)
        reasons: list[str] = ["source_file_missing"] if source_missing else []
        if not expected:
            return result("fresh" if not stored else "stale", reasons + ([] if not stored else ["source_empty"]), 0, source_missing)
        if not stored:
            return result("missing", reasons + ["no_chunks"], len(expected), source_missing)
        indexes = [row.chunk_index for row in stored]
        if indexes != list(range(len(stored))):
            return result("missing", reasons + ["chunk_index_gap"], len(expected), source_missing)
        if any(hashlib.sha256(row.content_text.encode()).hexdigest() != row.checksum for row in stored):
            return result("stale", reasons + ["chunk_checksum_mismatch"], len(expected), source_missing)
        expected_sums = [hashlib.sha256(chunk.encode()).hexdigest() for chunk in expected]
        if [row.checksum for row in stored] == expected_sums:
            if self._embeddings_differ(stored, expected, embedding_profile):
                return result("outdated", reasons + ["embedding_profile_changed"], len(expected), source_missing)
            return result("fresh", reasons, len(expected), source_missing)
        normalized = self._normalize_for_chunking(
            PromptFileService().read_prompt_asset(asset), runtime_settings.prompt_asset_parse_mode
        )
        if all(row.content_text in normalized for row in stored):
            return result("outdated", reasons + ["chunking_config_changed"], len(expected), source_missing)
        return result("stale", reasons + ["source_changed"], len(expected), source_missing)

    def _embeddings_differ(
        self,
        stored: list[AgentKnowledgeChunk],
        expected: list[str],
        embedding_profile: ModelProfile | None,
    ) -> bool:
        for row, chunk in zip(stored, expected):
            current = self.embed(chunk, embedding_profile)
            saved = row.embedding_json or []
            if len(saved) != len(current) or any(abs(a - b) > 1e-6 for a, b in zip(saved, current)):
                return True
        return False

    @staticmethod
    def _source_file_missing(asset: PromptAsset) -> bool:
        if not asset.content_path:
            return False
        try:
            service = PromptFileService()
            return not service._resolve(asset.content_path).exists()
        except ValueError:
            return True

    def _chunks_for_asset(
        self,
        asset: PromptAsset,
        runtime_settings,
        embedding_profile: ModelProfile | None,
    ) -> list[str]:
        content = PromptFileService().read_prompt_asset(asset)
        chunks = self.split_text(
            content,
            chunk_chars=(
                embedding_profile.rag_chunk_chars
                if embedding_profile and embedding_profile.rag_chunk_chars
                else runtime_settings.rag_chunk_chars
            ),
            chunk_overlap_chars=(
                embedding_profile.rag_chunk_overlap_chars
                if embedding_profile and embedding_profile.rag_chunk_overlap_chars is not None
                else runtime_settings.rag_chunk_overlap_chars
            ),
            parse_mode=runtime_settings.prompt_asset_parse_mode,
        )
        if len(chunks) > runtime_settings.rag_max_chunks_per_asset:
            raise ApiError("rag_chunk_limit_exceeded", "RAG chunk count exceeds document admin policy")
        return chunks

    async def _require_version_chunk_budget(self, asset: PromptAsset, chunks: list[str], runtime_settings) -> None:
        existing_count = await self.session.scalar(
            select(func.count(AgentKnowledgeChunk.id)).where(
                AgentKnowledgeChunk.agent_version_id == asset.agent_version_id,
                AgentKnowledgeChunk.prompt_asset_id != asset.id,
            )
        )
        if int(existing_count or 0) + len(chunks) > runtime_settings.rag_max_chunks_per_version:
            raise ApiError("rag_chunk_limit_exceeded", "RAG chunk count exceeds version admin policy")

    def _insert_chunks(
        self,
        asset: PromptAsset,
        chunks: list[str],
        embedding_profile: ModelProfile | None,
    ) -> None:
        for index, chunk in enumerate(chunks):
            embedding = self.embed(chunk, embedding_profile)
            self.session.add(
                AgentKnowledgeChunk(
                    agent_version_id=asset.agent_version_id,
                    prompt_asset_id=asset.id,
                    chunk_index=index,
                    content_text=chunk,
                    embedding_json=embedding,
                    embedding=embedding if self.uses_pgvector else None,
                    checksum=hashlib.sha256(chunk.encode()).hexdigest(),
                    token_count=len(self.tokenize(chunk)),
                )
            )

    async def delete_asset_index(self, prompt_asset_id: str) -> None:
        await self.session.execute(
            delete(AgentKnowledgeChunk).where(
                AgentKnowledgeChunk.prompt_asset_id == prompt_asset_id
            )
        )

    async def search(
        self,
        agent_version_id: str,
        query: str,
        *,
        top_k: int | None = None,
        prompt_asset_ids: list[str] | None = None,
    ) -> list[RagSearchResult]:
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        if prompt_asset_ids and len(prompt_asset_ids) > runtime_settings.rag_search_max_asset_filters:
            raise ApiError("rag_filter_limit_exceeded", "RAG document filter count exceeds admin policy")
        embedding_profile = await ModelProfileService(self.session).get_active_profile("embedding")
        query_vector = self.embed(query, embedding_profile)
        if self.uses_pgvector:
            return await self.search_pgvector(
                agent_version_id,
                query_vector,
                top_k=top_k,
                prompt_asset_ids=prompt_asset_ids,
            )
        return await self.search_json(
            agent_version_id,
            query_vector,
            top_k=top_k,
            prompt_asset_ids=prompt_asset_ids,
        )

    async def search_pgvector(
        self,
        agent_version_id: str,
        query_vector: list[float],
        *,
        top_k: int | None = None,
        prompt_asset_ids: list[str] | None = None,
    ) -> list[RagSearchResult]:
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        embedding_profile = await ModelProfileService(self.session).get_active_profile("embedding")
        limit = self._top_k(runtime_settings.rag_top_k, embedding_profile, requested_top_k=top_k)
        distance = AgentKnowledgeChunk.embedding.cosine_distance(query_vector).label("distance")
        filters = [
            AgentKnowledgeChunk.agent_version_id == agent_version_id,
            AgentKnowledgeChunk.embedding.is_not(None),
        ]
        if prompt_asset_ids:
            filters.append(AgentKnowledgeChunk.prompt_asset_id.in_(prompt_asset_ids))
        rows = list(
            (
                await self.session.execute(
                    select(AgentKnowledgeChunk, PromptAsset.file_name, distance)
                    .join(PromptAsset, PromptAsset.id == AgentKnowledgeChunk.prompt_asset_id)
                    .where(*filters)
                    .order_by(distance)
                    .limit(limit)
                )
            ).all()
        )
        return [
            RagSearchResult(
                prompt_asset_id=chunk.prompt_asset_id,
                file_name=file_name,
                chunk_index=chunk.chunk_index,
                score=max(0.0, 1.0 - float(distance_value or 0.0)),
                content=chunk.content_text,
            )
            for chunk, file_name, distance_value in rows
        ]

    async def search_json(
        self,
        agent_version_id: str,
        query_vector: list[float],
        *,
        top_k: int | None = None,
        prompt_asset_ids: list[str] | None = None,
    ) -> list[RagSearchResult]:
        runtime_settings = await SystemSettingsService(self.session).get_runtime_settings()
        embedding_profile = await ModelProfileService(self.session).get_active_profile("embedding")
        limit = self._top_k(runtime_settings.rag_top_k, embedding_profile, requested_top_k=top_k)
        filters = [AgentKnowledgeChunk.agent_version_id == agent_version_id]
        if prompt_asset_ids:
            filters.append(AgentKnowledgeChunk.prompt_asset_id.in_(prompt_asset_ids))
        rows = list(
            (
                await self.session.execute(
                    select(AgentKnowledgeChunk, PromptAsset.file_name)
                    .join(PromptAsset, PromptAsset.id == AgentKnowledgeChunk.prompt_asset_id)
                    .where(*filters)
                )
            ).all()
        )
        scored = [
            RagSearchResult(
                prompt_asset_id=chunk.prompt_asset_id,
                file_name=file_name,
                chunk_index=chunk.chunk_index,
                score=self.cosine(query_vector, chunk.embedding_json),
                content=chunk.content_text,
            )
            for chunk, file_name in rows
        ]
        scored.sort(key=lambda item: item.score, reverse=True)
        return scored[:limit]

    @property
    def uses_pgvector(self) -> bool:
        return self.session.get_bind().dialect.name == "postgresql"

    def split_text(
        self,
        content: str,
        *,
        chunk_chars: int,
        chunk_overlap_chars: int,
        parse_mode: str = "plain_text",
    ) -> list[str]:
        text = self._normalize_for_chunking(content, parse_mode)
        if not text:
            return []
        size = max(200, chunk_chars)
        overlap = min(max(0, chunk_overlap_chars), size // 2)
        if parse_mode == "markdown_sections":
            sections = [section.strip() for section in re.split(r"(?m)(?=^#{1,6}\s+)", text) if section.strip()]
            if len(sections) > 1:
                chunks = []
                for section in sections:
                    chunks.extend(self._fixed_chunks(section, size, overlap))
                return [chunk for chunk in chunks if chunk]
        return self._fixed_chunks(text, size, overlap)

    @staticmethod
    def _normalize_for_chunking(content: str, parse_mode: str) -> str:
        text = content.replace("\r\n", "\n").replace("\r", "\n").strip()
        if parse_mode == "compact_whitespace":
            text = re.sub(r"[ \t]+", " ", text)
            text = re.sub(r"\n{3,}", "\n\n", text)
        if parse_mode == "markdown_sections":
            text = re.sub(r"\n{3,}", "\n\n", text)
        return text

    @staticmethod
    def _fixed_chunks(text: str, size: int, overlap: int) -> list[str]:
        chunks = []
        start = 0
        while start < len(text):
            end = min(len(text), start + size)
            chunks.append(text[start:end].strip())
            if end == len(text):
                break
            start = end - overlap
        return [chunk for chunk in chunks if chunk]

    def embed(self, text: str, profile: ModelProfile | None = None) -> list[float]:
        dims = RAG_EMBEDDING_DIMENSIONS
        vector = [0.0 for _ in range(dims)]
        model_key = f"{profile.provider}:{profile.model_name}:" if profile is not None else ""
        for token in self.tokenize(text):
            digest = hashlib.sha256(f"{model_key}{token}".encode()).digest()
            index = int.from_bytes(digest[:2], "big") % dims
            vector[index] += 1.0
        norm = math.sqrt(sum(value * value for value in vector))
        if norm == 0:
            return vector
        return [value / norm for value in vector]

    @staticmethod
    def _top_k(
        default_top_k: int,
        profile: ModelProfile | None = None,
        *,
        requested_top_k: int | None = None,
    ) -> int:
        if requested_top_k is not None:
            return _clamp_int(requested_top_k, RAG_SEARCH_TOP_K_MIN, RAG_SEARCH_TOP_K_MAX)
        configured_top_k = profile.rag_top_k if profile is not None and profile.rag_top_k else default_top_k
        return _clamp_int(configured_top_k, RAG_SEARCH_TOP_K_MIN, RAG_SEARCH_TOP_K_MAX)

    @staticmethod
    def tokenize(text: str) -> list[str]:
        return re.findall(r"[\w가-힣]+", text.lower())

    @staticmethod
    def cosine(left: list[float], right: list[float]) -> float:
        if not left or not right:
            return 0.0
        size = min(len(left), len(right))
        return sum(left[index] * right[index] for index in range(size))


def format_rag_results(results: list[RagSearchResult]) -> dict:
    return {
        "matches": [
            {
                "prompt_asset_id": item.prompt_asset_id,
                "file_name": item.file_name,
                "chunk_index": item.chunk_index,
                "score": round(item.score, 4),
                "content": item.content,
            }
            for item in results
        ]
    }


def _clamp_int(value: int, minimum: int, maximum: int) -> int:
    return max(minimum, min(maximum, int(value)))
