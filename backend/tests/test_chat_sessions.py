from __future__ import annotations

from release_fixtures import approved_agent

import pytest
from sqlalchemy import event, select

from app.api.routes.chats import list_chat_messages, list_chat_sessions
from app.api.routes.hub import get_hub_agent, list_hub_agents
from app.core.errors import ApiError
from app.models.audit import AuditLog
from app.models.agent import AgentVersion
from app.models.chat import ChatMessage, ChatSession
from app.models.run import AgentRun, AgentRunAgent, AgentRunStep
from app.models.user import User
from app.schemas.agent import AgentCreate
from app.services.agent_service import AgentService
from app.services.publish_service import PublishService
from app.services.run_service import RunService


async def make_users(session):
    user = User(email="chat-user@example.com", display_name="Chat User", role="user")
    admin = User(email="chat-admin@example.com", display_name="Chat Admin", role="admin")
    session.add_all([user, admin])
    await session.commit()
    return user, admin


@pytest.mark.asyncio
async def test_history_and_hub_query_budget(session) -> None:
    user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="공식 리뷰어",
            short_description="A",
            long_description="A",
            system_prompt="You are reviewer A.",
        ),
        "req-a",
    )
    refs = [{
        "agent_id": agent.id,
        "version_id": agent.current_published_version_id,
        "name": agent.name,
        "source": "hub",
    }]
    for index in range(20):
        session.add(ChatSession(
            owner_user_id=user.id,
            title=str(index),
            selected_agent_refs=refs if index < 15 else [],
        ))
    await session.commit()
    statements = []

    def record_query(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    engine = session.get_bind()
    event.listen(engine, "before_cursor_execute", record_query)
    try:
        history = await list_chat_sessions(session, user)
        history_count = len(statements)
        statements.clear()
        cards = await list_hub_agents(session, user)
    finally:
        event.remove(engine, "before_cursor_execute", record_query)

    assert len(history) == 20
    assert sum(len(item.selected_agents) for item in history) == 15
    assert [card.agent_id for card in cards] == [agent.id]
    assert history_count <= 3
    assert len(statements) <= 2
    assert all("system_prompt" not in sql for sql in statements)


@pytest.mark.asyncio
async def test_unified_chat_resolves_agent_ids_to_published_versions(session) -> None:
    user, admin = await make_users(session)
    first = await approved_agent(session,
        admin,
        AgentCreate(
            name="공식 리뷰어 A",
            short_description="A",
            long_description="A",
            system_prompt="You are reviewer A.",
        ),
        "req-a",
    )
    second = await approved_agent(session,
        admin,
        AgentCreate(
            name="공식 리뷰어 B",
            short_description="B",
            long_description="B",
            system_prompt="You are reviewer B.",
        ),
        "req-b",
    )
    service = RunService(session)
    version_ids = await service.resolve_published_version_ids([first.id, second.id], [])
    assert version_ids == [first.current_published_version_id, second.current_published_version_id]
    assert service.effective_execution_mode(version_ids) == "all_selected_multi_agent"
    chat_session = await service.create_or_get_run_session(user, None, "req-session")
    run = await service.create_run(
        user,
        chat_session.id,
        "검토해줘",
        version_ids,
        "all_selected_multi_agent",
        "req-run",
    )
    assert run.session_id == chat_session.id


@pytest.mark.asyncio
async def test_single_agent_chat_uses_single_agent_execution_mode(session) -> None:
    user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="단일 실행 리뷰어",
            short_description="single",
            long_description="single",
            system_prompt="You answer directly.",
        ),
        "req-single",
    )
    service = RunService(session)
    version_ids = await service.resolve_published_version_ids([agent.id], [])
    execution_mode = service.effective_execution_mode(version_ids)
    chat_session = await service.create_or_get_run_session(user, None, "req-session")
    run = await service.create_run(user, chat_session.id, "바로 답해줘", version_ids, execution_mode, "req-run")

    assert execution_mode == "single_agent"
    assert run.execution_mode == "single_agent"


@pytest.mark.asyncio
async def test_run_service_lists_recent_history_excluding_current_run(session) -> None:
    user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="히스토리 계산 에이전트",
            short_description="history",
            long_description="history",
            system_prompt="Use recent conversation.",
        ),
        "req-history-agent",
    )
    service = RunService(session)
    chat_session = await service.create_session(user, "History chat", "req-history-session")
    version_ids = [agent.current_published_version_id]
    first_run = await service.create_run(
        user,
        chat_session.id,
        "1+2 계산해줘",
        version_ids,
        "single_agent",
        "req-history-first",
    )
    session.add(
        ChatMessage(
            session_id=chat_session.id,
            role="assistant",
            content="1+2 = 3",
            run_id=first_run.id,
        )
    )
    await session.commit()
    current_run = await service.create_run(
        user,
        chat_session.id,
        "이유도 알려줘",
        version_ids,
        "single_agent",
        "req-history-current",
    )

    history = await service.list_recent_history(
        chat_session.id,
        exclude_run_id=current_run.id,
        turns=5,
    )

    assert history == [
        {"role": "user", "content": "1+2 계산해줘"},
        {"role": "assistant", "content": "1+2 = 3"},
    ]


@pytest.mark.asyncio
async def test_run_service_updates_chat_session_title_and_user_message(session) -> None:
    user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="이력 저장 에이전트",
            short_description="history",
            long_description="history",
            system_prompt="Save chat history.",
        ),
        "req-history-title-agent",
    )
    service = RunService(session)
    chat_session = await service.create_session(user, "MVP chat", "req-history-title-session")

    await service.create_run(
        user,
        chat_session.id,
        "이 대화를 사용자별 이력으로 저장해줘",
        [agent.current_published_version_id],
        "single_agent",
        "req-history-title-run",
    )
    messages = list(
        (
            await session.scalars(select(ChatMessage).where(ChatMessage.session_id == chat_session.id))
        ).all()
    )

    assert chat_session.title == "이 대화를 사용자별 이력으로 저장해줘"
    assert [(message.role, message.content) for message in messages] == [
        ("user", "이 대화를 사용자별 이력으로 저장해줘")
    ]


@pytest.mark.asyncio
async def test_chat_message_list_is_scoped_to_owner(session) -> None:
    user, _admin = await make_users(session)
    other_user = User(email="other-user@example.com", display_name="Other User", role="user")
    session.add(other_user)
    await session.commit()
    chat_session = await RunService(session).create_session(user, "사용자별 이력", "req-owner-history")
    session.add_all(
        [
            ChatMessage(session_id=chat_session.id, role="user", content="내 이력", run_id=None),
            ChatMessage(
                session_id=chat_session.id,
                role="assistant",
                content="저장됨",
                run_id=None,
                metadata_json={
                    "rag_references": [
                        {
                            "prompt_asset_id": "asset-1",
                            "file_name": "업무 지식.md",
                            "chunk_index": 0,
                            "score": 0.9,
                            "content": "근거 청크",
                        }
                    ]
                },
            ),
        ]
    )
    await session.commit()

    messages = await list_chat_messages(chat_session.id, session, user)

    assert [(message.role, message.content) for message in messages] == [
        ("user", "내 이력"),
        ("assistant", "저장됨"),
    ]
    assert messages[1].rag_references[0]["file_name"] == "업무 지식.md"
    with pytest.raises(ApiError) as error:
        await list_chat_messages(chat_session.id, session, other_user)
    assert error.value.code == "not_found"
    assert error.value.status_code == 404


@pytest.mark.asyncio
async def test_run_service_lists_latest_session_agent_cards(session) -> None:
    user, admin = await make_users(session)
    first = await approved_agent(session,
        admin,
        AgentCreate(
            name="기획 리뷰어",
            short_description="기획 검토",
            long_description="기획 검토",
            system_prompt="Review plans.",
        ),
        "req-agent-first",
    )
    second = await approved_agent(session,
        admin,
        AgentCreate(
            name="계산 에이전트",
            short_description="계산 검산",
            long_description="계산 검산",
            system_prompt="Check calculations.",
        ),
        "req-agent-second",
    )
    service = RunService(session)
    chat_session = await service.create_session(user, "조합 복원 테스트", "req-session")
    await service.create_run(
        user,
        chat_session.id,
        "첫 조합",
        [first.current_published_version_id, second.current_published_version_id],
        "all_selected_multi_agent",
        "req-run-first",
    )
    await service.create_run(
        user,
        chat_session.id,
        "최근 조합",
        [second.current_published_version_id],
        "single_agent",
        "req-run-second",
    )

    # Sessions created before selected_agent_refs was introduced use the latest run.
    chat_session.selected_agent_refs = []
    await session.commit()
    cards = (await service.list_latest_agent_cards_by_session_ids([chat_session.id]))[chat_session.id]
    assert await service.list_latest_agent_cards_by_session_ids(
        [chat_session.id], user=admin
    ) == {chat_session.id: []}

    assert [card["agent_id"] for card in cards] == [second.id]
    assert cards[0]["name"] == "계산 에이전트"
    assert cards[0]["version_id"] == second.current_published_version_id


@pytest.mark.asyncio
async def test_chat_session_reconciles_updated_hub_agent_to_current_version(session) -> None:
    user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="업데이트 대상 에이전트",
            short_description="v1",
            long_description="v1",
            system_prompt="Answer as v1.",
        ),
        "req-update-agent",
    )
    old_version_id = agent.current_published_version_id
    assert old_version_id is not None
    service = RunService(session)
    chat_session = await service.create_session(user, "업데이트 복원", "req-update-session")
    await service.create_run(
        user,
        chat_session.id,
        "v1으로 먼저 실행",
        [old_version_id],
        "single_agent",
        "req-update-run",
    )

    next_version = AgentVersion(
        agent_id=agent.id,
        version_number=2,
        lifecycle_status="published",
        system_prompt="Answer as v2.",
        model_provider="fake",
        model_name="fake-deterministic",
    )
    session.add(next_version)
    await session.flush()
    agent.current_published_version_id = next_version.id
    await session.commit()

    history = await list_chat_sessions(session, user)
    assert history[0].selected_agents[0].version_id == next_version.id
    assert chat_session.selected_agent_refs[0]["version_id"] == old_version_id
    hub_card = await get_hub_agent(agent.id, session, user)
    assert hub_card.version_id == next_version.id
    assert hub_card.usage_count == 1
    selection = await service.get_reconciled_chat_session_agents(user, chat_session.id)

    assert selection["selected_agents"][0]["version_id"] == next_version.id
    assert selection["notices"][0]["type"] == "updated"
    assert selection["notices"][0]["previous_version_id"] == old_version_id
    assert chat_session.selected_agent_refs[0]["version_id"] == next_version.id
    assert await service.resolve_published_version_ids([], [old_version_id], user=user) == [next_version.id]


@pytest.mark.asyncio
async def test_chat_session_reconciles_unavailable_agent_and_persists_removal(session) -> None:
    user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="삭제된 선택 에이전트",
            short_description="remove",
            long_description="remove",
            system_prompt="Answer before removal.",
        ),
        "req-remove-agent",
    )
    version_id = agent.current_published_version_id
    assert version_id is not None
    service = RunService(session)
    chat_session = await service.create_session(user, "삭제 복원", "req-remove-session")
    await service.create_run(
        user,
        chat_session.id,
        "삭제 전에 실행",
        [version_id],
        "single_agent",
        "req-remove-run",
    )

    await PublishService(session).disable_agent(admin, agent.id, "req-remove-disable")
    selection = await service.get_reconciled_chat_session_agents(user, chat_session.id)

    assert selection["selected_agents"] == []
    assert selection["notices"][0]["type"] == "removed"
    assert selection["notices"][0]["previous_version_id"] == version_id
    assert chat_session.selected_agent_refs == []


@pytest.mark.asyncio
async def test_owner_draft_agent_version_can_run_and_restore_in_chat(session) -> None:
    user, admin = await make_users(session)
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="내 초안 검토자",
            short_description="개인 초안",
            long_description="개인 초안 실행",
            system_prompt="Answer from the owner's draft.",
        ),
        "req-draft-agent",
    )
    version_id = agent.versions[0].id
    service = RunService(session)

    assert await service.resolve_published_version_ids([], [version_id], user=user) == [version_id]
    with pytest.raises(ApiError) as blocked:
        await service.resolve_published_version_ids([], [version_id], user=admin)
    assert blocked.value.code == "unpublished_agent"

    chat_session = await service.create_session(user, "내 초안 실행", "req-draft-session")
    await service.create_run(user, chat_session.id, "초안으로 답해줘", [version_id], "single_agent", "req-draft-run")

    cards = (await service.list_latest_agent_cards_by_session_ids([chat_session.id], user=user))[chat_session.id]
    assert cards[0]["version_id"] == version_id
    assert cards[0]["source"] == "mine"
    assert cards[0]["lifecycle_status"] == "draft"
    assert (await service.list_latest_agent_cards_by_session_ids([chat_session.id]))[chat_session.id] == []


@pytest.mark.asyncio
async def test_owner_draft_version_can_run_even_if_hub_status_is_disabled(session) -> None:
    user, admin = await make_users(session)
    agent = await AgentService(session).create_agent(
        user,
        AgentCreate(
            name="중지된 Hub 초안",
            short_description="Hub 중지 후 초안",
            long_description="Hub 중지 후에도 소유자는 초안을 실행",
            system_prompt="Answer from the draft even when Hub is disabled.",
        ),
        "req-disabled-draft-agent",
    )
    version_id = agent.versions[0].id
    agent.status = "disabled"
    agent.visibility = "official"
    await session.commit()

    service = RunService(session)

    assert await service.resolve_published_version_ids([], [version_id], user=user) == [version_id]
    with pytest.raises(ApiError) as blocked:
        await service.resolve_published_version_ids([], [version_id], user=admin)
    assert blocked.value.code == "unpublished_agent"


@pytest.mark.asyncio
async def test_run_service_deletes_chat_session_and_trace(session) -> None:
    user, admin = await make_users(session)
    agent = await approved_agent(session,
        admin,
        AgentCreate(
            name="삭제 이력 에이전트",
            short_description="delete",
            long_description="delete",
            system_prompt="Remember deletion.",
        ),
        "req-delete-agent",
    )
    service = RunService(session)
    chat_session = await service.create_session(user, "삭제할 대화", "req-delete-session")
    run = await service.create_run(
        user,
        chat_session.id,
        "삭제 전에 저장",
        [agent.current_published_version_id],
        "single_agent",
        "req-delete-run",
    )
    session.add(ChatMessage(session_id=chat_session.id, role="assistant", content="저장됨", run_id=run.id))
    session.add(
        AgentRunStep(
            run_id=run.id,
            step_type="worker",
            status="completed",
            input_preview="삭제 전 trace",
            output_text="저장된 trace",
        )
    )
    await session.commit()

    await service.delete_session(user, chat_session.id, "req-delete")

    assert await session.get(ChatSession, chat_session.id) is None
    messages = list(
        (
            await session.scalars(select(ChatMessage).where(ChatMessage.session_id == chat_session.id))
        ).all()
    )
    assert messages == []
    assert await session.get(AgentRun, run.id) is None
    trace_agents = list(
        (
            await session.scalars(select(AgentRunAgent).where(AgentRunAgent.run_id == run.id))
        ).all()
    )
    trace_steps = list(
        (
            await session.scalars(select(AgentRunStep).where(AgentRunStep.run_id == run.id))
        ).all()
    )
    assert trace_agents == []
    assert trace_steps == []
    audit = (
        await session.scalars(
            select(AuditLog).where(
                AuditLog.action == "chat_session.deleted",
                AuditLog.entity_id == chat_session.id,
            )
        )
    ).one()
    assert audit.request_id == "req-delete"


@pytest.mark.asyncio
async def test_run_service_bulk_deletes_only_owned_chat_sessions(session) -> None:
    user, admin = await make_users(session)
    other_user = User(email="other-bulk@example.com", display_name="Other Bulk", role="user")
    session.add(other_user)
    await session.commit()
    service = RunService(session)
    first = await service.create_session(user, "첫 대화", "req-bulk-first")
    second = await service.create_session(user, "둘째 대화", "req-bulk-second")
    other = await service.create_session(other_user, "남의 대화", "req-bulk-other")
    session.add_all(
        [
            ChatMessage(session_id=first.id, role="user", content="삭제 1", run_id=None),
            ChatMessage(session_id=second.id, role="assistant", content="삭제 2", run_id=None),
            ChatMessage(session_id=other.id, role="user", content="유지", run_id=None),
        ]
    )
    await session.commit()

    deleted_ids = await service.delete_sessions(user, [first.id, second.id, other.id], "req-bulk-delete")

    assert set(deleted_ids) == {first.id, second.id}
    assert await session.get(ChatSession, first.id) is None
    assert await session.get(ChatSession, second.id) is None
    assert await session.get(ChatSession, other.id) is not None
    remaining_messages = list((await session.scalars(select(ChatMessage))).all())
    assert [message.content for message in remaining_messages] == ["유지"]
    audits = list(
        (
            await session.scalars(
                select(AuditLog).where(
                    AuditLog.action == "chat_session.deleted",
                    AuditLog.request_id == "req-bulk-delete",
                )
            )
        ).all()
    )
    assert {audit.entity_id for audit in audits} == {first.id, second.id}


@pytest.mark.asyncio
async def test_run_service_delete_all_sessions_is_user_scoped(session) -> None:
    user, _admin = await make_users(session)
    other_user = User(email="other-clear@example.com", display_name="Other Clear", role="user")
    session.add(other_user)
    await session.commit()
    service = RunService(session)
    first = await service.create_session(user, "전체 삭제 1", "req-clear-first")
    second = await service.create_session(user, "전체 삭제 2", "req-clear-second")
    other = await service.create_session(other_user, "유지 대화", "req-clear-other")

    deleted_ids = await service.delete_all_sessions(user, "req-clear-all")

    assert set(deleted_ids) == {first.id, second.id}
    assert await session.get(ChatSession, first.id) is None
    assert await session.get(ChatSession, second.id) is None
    assert await session.get(ChatSession, other.id) is not None
