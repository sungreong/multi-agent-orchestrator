from unittest.mock import patch

import pytest
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import select
from test_chat_sessions import AgentCreate, AgentService, RunService
from test_runtime_events import parse_sse

from app.api.routes.runs import (
    RuntimeClient,
    UnifiedRunStreamRequest,
    cancel_run,
    create_streaming_response,
)
from app.core.errors import ApiError
from app.models.run import AgentRun, AgentRunAgent
from app.schemas.chat import RunOptions
from app.schemas.common import PublicMetadata
from app.services.run_scheduler import build_internal_request


async def prepare(session, user):
    ids = []
    for name in ("alpha", "beta"):
        agent = await AgentService(session).create_agent(user, AgentCreate(
            name=name, short_description="review draft", long_description="review draft test",
            system_prompt="Answer from this draft.",
        ), "req" + name)
        ids.append(agent.versions[0].id)
    payload = UnifiedRunStreamRequest(
        input_message="case", selected_agent_version_ids=ids, execution_mode="compare_mode"
    )
    return await create_streaming_response(payload, build_internal_request("test"), session, user)


@pytest.mark.asyncio
async def test_offline_runtime_closes_run_and_excludes_question(session, scenario_users):
    async def offline(self, payload):
        raise ConnectionError("offline")
        yield b""

    response = await prepare(session, scenario_users[0])
    with patch.object(RuntimeClient, "stream_run", offline):
        events = [parse_sse(chunk) async for chunk in response.body_iterator]
    assert [name for name, _ in events] == ["run.created", "run.failed"]
    assert events[-1][1]["error"] == "runtime_unavailable"
    session.expire_all()
    run = await session.scalar(select(AgentRun))
    assert run.execution_mode == "compare_mode"
    assert run.status == "failed" and run.completed_at
    assert [row.status for row in await session.scalars(select(AgentRunAgent))] == ["failed"] * 2
    assert not await RunService(session).list_recent_history(run.session_id, exclude_run_id=None, turns=2)


@pytest.mark.asyncio
async def test_only_owner_can_cancel_and_disconnect_cannot_overwrite(session, scenario_users):
    owner, other = scenario_users
    response = await prepare(session, owner)
    _, data = parse_sse(await anext(response.body_iterator))
    run_id = data["run_id"]
    with pytest.raises(ApiError) as exc:
        await cancel_run(run_id, session, other)
    assert exc.value.status_code == 404
    assert (await cancel_run(run_id, session, owner))["status"] == "cancelled"
    await response.body_iterator.aclose()
    session.expire_all()
    assert (await session.get(AgentRun, run_id)).status == "cancelled"
    assert [row.status for row in await session.scalars(select(AgentRunAgent))] == ["cancelled"] * 2


def test_public_snapshot_redacts_nested_credentials():
    private = {"profiles": [{"api_key_value": "dummy", "effective_api_key_value": "dummy", "name": "test"}]}
    assert TypeAdapter(PublicMetadata).validate_python(private) == {"profiles": [{"name": "test"}]}
    assert "api_key_value" in private["profiles"][0]


def test_cost_limit_requires_explicit_price():
    with pytest.raises(ValidationError):
        RunOptions(max_output_usd=1)


@pytest.mark.asyncio
async def test_unanswered_created_question_is_not_model_history(session, scenario_users):
    response = await prepare(session, scenario_users[0])
    await anext(response.body_iterator)
    run = await session.scalar(select(AgentRun))
    assert run.status == "created"
    assert not await RunService(session).list_recent_history(run.session_id, exclude_run_id=None, turns=2)
    await response.body_iterator.aclose()
