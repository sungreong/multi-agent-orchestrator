from datetime import UTC, datetime, timedelta

from app.api.routes.chats import list_chat_messages
from app.models.chat import ChatMessage, ChatSession
from app.models.run import AgentRun
from app.services.run_service import RunService


async def test_same_timestamp_keeps_turns_in_run_order(session, scenario_users):
    user, _ = scenario_users
    chat = ChatSession(owner_user_id=user.id)
    session.add(chat)
    await session.flush()
    stamp = datetime.now(UTC)
    for index, run_id in enumerate(["z-first", "a-last"]):
        session.add(AgentRun(
            id=run_id, session_id=chat.id, user_id=user.id, input_message="question",
            execution_mode="single_agent", created_at=stamp - timedelta(seconds=2 - index),
        ))
        for role in ("user", "assistant"):
            session.add(ChatMessage(
                session_id=chat.id, run_id=run_id, role=role,
                content=f"{index}-{role}", created_at=stamp,
            ))
    await session.commit()
    messages = await list_chat_messages(chat.id, session, user)
    assert [m.content for m in messages] == ["0-user", "0-assistant", "1-user", "1-assistant"]
    latest = await RunService(session).list_recent_history(chat.id, exclude_run_id=None, turns=1)
    assert [m["content"] for m in latest] == ["1-user", "1-assistant"]
