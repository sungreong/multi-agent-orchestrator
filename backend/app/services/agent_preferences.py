from __future__ import annotations

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.errors import ApiError
from app.models.agent import Agent
from app.models.agent_preferences import AgentMemoryEntry, AnswerFeedback
from app.models.run import AgentRun

MAX_MEMORY_ENTRIES = 20
MAX_MEMORY_CHARS = 500
MAX_COMMENT_CHARS = 1000
MAX_INJECTED_CHARS = 4000


def _not_found(what: str) -> ApiError:
    return ApiError("not_found", f"{what}을(를) 찾을 수 없습니다.", status.HTTP_404_NOT_FOUND)


def _clean_memory(content: str) -> str:
    text = (content or "").strip()
    if not text:
        raise ApiError("validation_error", "메모리 내용을 입력하세요.")
    if len(text) > MAX_MEMORY_CHARS:
        raise ApiError("validation_error", f"메모리는 {MAX_MEMORY_CHARS}자 이내로 입력하세요.")
    return text


async def memory_for(session: AsyncSession, user_id: str, agent_id: str) -> str:
    """사용자가 직접 등록하고 활성화한 메모리만 프롬프트 주입용 문자열로 반환한다. 없으면 빈 문자열."""
    rows = (
        await session.scalars(
            select(AgentMemoryEntry)
            .where(
                AgentMemoryEntry.user_id == user_id,
                AgentMemoryEntry.agent_id == agent_id,
                AgentMemoryEntry.enabled.is_(True),
            )
            .order_by(AgentMemoryEntry.created_at, AgentMemoryEntry.id)
        )
    ).all()
    lines: list[str] = []
    total = 0
    for row in rows:
        line = f"- {row.content.strip()}"
        if total + len(line) > MAX_INJECTED_CHARS:
            break
        lines.append(line)
        total += len(line) + 1
    if not lines:
        return ""
    return "사용자가 직접 등록한 이 에이전트용 메모리:\n" + "\n".join(lines)


class AgentPreferencesService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # ---- memory ----
    async def _require_agent(self, user_id: str, agent_id: str) -> None:
        agent = await self.session.get(Agent, agent_id)
        if not agent or agent.status == "archived" or not (
            agent.owner_user_id == user_id or (agent.status == "published" and agent.visibility == "official")
        ):
            raise _not_found("에이전트")

    async def list_memories(self, user_id: str, agent_id: str | None = None) -> list[AgentMemoryEntry]:
        stmt = select(AgentMemoryEntry).where(AgentMemoryEntry.user_id == user_id)
        if agent_id:
            stmt = stmt.where(AgentMemoryEntry.agent_id == agent_id)
        stmt = stmt.order_by(AgentMemoryEntry.created_at, AgentMemoryEntry.id)
        return list((await self.session.scalars(stmt)).all())

    async def create_memory(self, user_id: str, agent_id: str, content: str) -> AgentMemoryEntry:
        text = _clean_memory(content)
        await self._require_agent(user_id, agent_id)
        count = await self.session.scalar(
            select(func.count())
            .select_from(AgentMemoryEntry)
            .where(AgentMemoryEntry.user_id == user_id, AgentMemoryEntry.agent_id == agent_id)
        )
        if (count or 0) >= MAX_MEMORY_ENTRIES:
            raise ApiError(
                "memory_limit", f"에이전트당 메모리는 최대 {MAX_MEMORY_ENTRIES}개까지 저장할 수 있습니다."
            )
        entry = AgentMemoryEntry(user_id=user_id, agent_id=agent_id, content=text, enabled=True)
        self.session.add(entry)
        await self.session.commit()
        await self.session.refresh(entry)
        return entry

    async def _own_memory(self, user_id: str, memory_id: str) -> AgentMemoryEntry:
        entry = await self.session.get(AgentMemoryEntry, memory_id)
        if entry is None or entry.user_id != user_id:
            raise _not_found("메모리")
        return entry

    async def update_memory(
        self, user_id: str, memory_id: str, content: str | None, enabled: bool | None
    ) -> AgentMemoryEntry:
        entry = await self._own_memory(user_id, memory_id)
        if content is not None:
            entry.content = _clean_memory(content)
        if enabled is not None:
            entry.enabled = enabled
        await self.session.commit()
        await self.session.refresh(entry)
        return entry

    async def delete_memory(self, user_id: str, memory_id: str) -> None:
        entry = await self._own_memory(user_id, memory_id)
        await self.session.delete(entry)
        await self.session.commit()

    async def clear_memories(self, user_id: str, agent_id: str) -> int:
        result = await self.session.execute(
            delete(AgentMemoryEntry).where(
                AgentMemoryEntry.user_id == user_id, AgentMemoryEntry.agent_id == agent_id
            )
        )
        await self.session.commit()
        return result.rowcount or 0

    async def set_agent_memory_enabled(self, user_id: str, agent_id: str, enabled: bool) -> int:
        result = await self.session.execute(
            update(AgentMemoryEntry)
            .where(AgentMemoryEntry.user_id == user_id, AgentMemoryEntry.agent_id == agent_id)
            .values(enabled=enabled)
        )
        await self.session.commit()
        return result.rowcount or 0

    # ---- feedback ----
    async def _own_completed_run(self, user_id: str, run_id: str) -> AgentRun:
        run = await self.session.get(AgentRun, run_id)
        if run is None or run.user_id != user_id:
            raise _not_found("실행 기록")
        return run

    async def get_feedback(self, user_id: str, run_id: str) -> AnswerFeedback | None:
        return await self.session.scalar(
            select(AnswerFeedback).where(
                AnswerFeedback.user_id == user_id, AnswerFeedback.run_id == run_id
            )
        )

    async def upsert_feedback(
        self, user_id: str, run_id: str, rating: int, comment: str
    ) -> AnswerFeedback:
        run = await self._own_completed_run(user_id, run_id)
        if run.status != "completed":
            raise ApiError("run_not_completed", "완료된 답변에만 평가를 남길 수 있습니다.")
        if rating < 1 or rating > 5:
            raise ApiError("validation_error", "평점은 1~5 사이여야 합니다.")
        text = (comment or "").strip()
        if len(text) > MAX_COMMENT_CHARS:
            raise ApiError("validation_error", f"코멘트는 {MAX_COMMENT_CHARS}자 이내로 입력하세요.")
        feedback = await self.get_feedback(user_id, run_id)
        if feedback is None:
            feedback = AnswerFeedback(user_id=user_id, run_id=run_id, rating=rating, comment=text)
            self.session.add(feedback)
        else:
            feedback.rating = rating
            feedback.comment = text
        await self.session.commit()
        await self.session.refresh(feedback)
        return feedback

    async def delete_feedback(self, user_id: str, run_id: str) -> None:
        feedback = await self.get_feedback(user_id, run_id)
        if feedback is None:
            raise _not_found("평가")
        await self.session.delete(feedback)
        await self.session.commit()

    async def list_feedback(
        self, user_id: str, limit: int = 50, offset: int = 0
    ) -> list[tuple[AnswerFeedback, AgentRun]]:
        rows = await self.session.execute(
            select(AnswerFeedback, AgentRun)
            .join(AgentRun, AgentRun.id == AnswerFeedback.run_id)
            .where(AnswerFeedback.user_id == user_id)
            .order_by(AnswerFeedback.updated_at.desc(), AnswerFeedback.id)
            .limit(limit)
            .offset(offset)
        )
        return [(fb, run) for fb, run in rows.all()]
