from __future__ import annotations

import pytest

from app.core.errors import ApiError
from app.models.agent import Agent
from app.models.agent_preferences import AgentMemoryEntry, AnswerFeedback  # noqa: F401
from app.models.run import AgentRun
from app.services.agent_preferences import (
    MAX_MEMORY_ENTRIES,
    AgentPreferencesService,
    memory_for,
)


async def _agent(session, owner, name="A") -> Agent:
    agent = Agent(owner_user_id=owner.id, name=name)
    session.add(agent)
    await session.commit()
    return agent


async def _run(session, user, status="completed") -> AgentRun:
    run = AgentRun(user_id=user.id, status=status, input_message="질문", final_answer="답변")
    session.add(run)
    await session.commit()
    return run


@pytest.mark.asyncio
async def test_memory_is_opt_in_and_empty_by_default(session, scenario_users) -> None:
    user, _admin = scenario_users
    agent = await _agent(session, user)
    assert await memory_for(session, user.id, agent.id) == ""


@pytest.mark.asyncio
async def test_memory_crud_disable_and_clear(session, scenario_users) -> None:
    user, _admin = scenario_users
    agent = await _agent(session, user)
    svc = AgentPreferencesService(session)

    first = await svc.create_memory(user.id, agent.id, "  항상 표로 답변  ")
    second = await svc.create_memory(user.id, agent.id, "존댓말 사용")
    text = await memory_for(session, user.id, agent.id)
    assert "- 항상 표로 답변" in text and "- 존댓말 사용" in text

    await svc.update_memory(user.id, first.id, "요약 먼저", None)
    await svc.update_memory(user.id, second.id, None, False)
    text = await memory_for(session, user.id, agent.id)
    assert "요약 먼저" in text and "존댓말" not in text

    assert await svc.set_agent_memory_enabled(user.id, agent.id, False) == 2
    assert await memory_for(session, user.id, agent.id) == ""
    await svc.set_agent_memory_enabled(user.id, agent.id, True)
    assert "요약 먼저" in await memory_for(session, user.id, agent.id)

    await svc.delete_memory(user.id, first.id)
    assert len(await svc.list_memories(user.id, agent.id)) == 1
    assert await svc.clear_memories(user.id, agent.id) == 1
    assert await memory_for(session, user.id, agent.id) == ""


@pytest.mark.asyncio
async def test_memory_is_isolated_per_user_and_validated(session, scenario_users) -> None:
    user, admin = scenario_users
    agent = await _agent(session, user)
    svc = AgentPreferencesService(session)
    entry = await svc.create_memory(user.id, agent.id, "비공개 선호")

    assert await memory_for(session, admin.id, agent.id) == ""
    with pytest.raises(ApiError):
        await svc.update_memory(admin.id, entry.id, "탈취", None)
    with pytest.raises(ApiError):
        await svc.delete_memory(admin.id, entry.id)
    with pytest.raises(ApiError):
        await svc.create_memory(user.id, agent.id, "   ")
    with pytest.raises(ApiError):
        await svc.create_memory(user.id, agent.id, "x" * 501)
    with pytest.raises(ApiError):
        await svc.create_memory(user.id, "missing-agent", "내용")


@pytest.mark.asyncio
async def test_memory_entry_limit(session, scenario_users) -> None:
    user, _admin = scenario_users
    agent = await _agent(session, user)
    svc = AgentPreferencesService(session)
    for i in range(MAX_MEMORY_ENTRIES):
        await svc.create_memory(user.id, agent.id, f"항목 {i}")
    with pytest.raises(ApiError):
        await svc.create_memory(user.id, agent.id, "초과")


@pytest.mark.asyncio
async def test_feedback_upsert_list_delete(session, scenario_users) -> None:
    user, _admin = scenario_users
    run = await _run(session, user)
    svc = AgentPreferencesService(session)

    assert await svc.get_feedback(user.id, run.id) is None
    created = await svc.upsert_feedback(user.id, run.id, 4, " 좋음 ")
    updated = await svc.upsert_feedback(user.id, run.id, 2, "아쉬움")
    assert created.id == updated.id
    assert (updated.rating, updated.comment) == (2, "아쉬움")

    history = await svc.list_feedback(user.id)
    assert len(history) == 1 and history[0][1].id == run.id

    await svc.delete_feedback(user.id, run.id)
    assert await svc.list_feedback(user.id) == []
    with pytest.raises(ApiError):
        await svc.delete_feedback(user.id, run.id)


@pytest.mark.asyncio
async def test_feedback_requires_own_completed_run_and_valid_rating(session, scenario_users) -> None:
    user, admin = scenario_users
    done = await _run(session, user)
    running = await _run(session, user, status="running")
    svc = AgentPreferencesService(session)

    with pytest.raises(ApiError):
        await svc.upsert_feedback(admin.id, done.id, 5, "")
    with pytest.raises(ApiError):
        await svc.upsert_feedback(user.id, running.id, 5, "")
    with pytest.raises(ApiError):
        await svc.upsert_feedback(user.id, done.id, 0, "")
    with pytest.raises(ApiError):
        await svc.upsert_feedback(user.id, done.id, 6, "")
    with pytest.raises(ApiError):
        await svc.upsert_feedback(user.id, done.id, 3, "x" * 1001)
    assert await svc.list_feedback(admin.id) == []
