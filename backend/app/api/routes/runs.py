from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.database import get_session
from app.core.errors import ApiError
from app.core.security import get_current_user, get_request_id
from app.models.run import AgentRun
from app.models.run import AgentRunAgent
from app.models.user import User
from app.repositories.run_repository import RunRepository
from app.schemas.chat import RunStreamRequest, RunTrace, UnifiedRunStreamRequest
from app.schemas.runtime import ChatHistoryMessage
from app.schemas.runtime import RuntimeAgentVersion, RuntimeRunRequest, RuntimeTool
from app.schemas.system_setting import RuntimeSettingsRead
from app.services.prompt_file_service import PromptFileService
from app.services.run_service import RunService
from app.services.runtime_client import RuntimeClient
from app.services.system_settings_service import SystemSettingsService

router = APIRouter(tags=["runs"])

SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


async def build_runtime_payload(
    session: AsyncSession,
    run: AgentRun,
    selected_version_ids: list[str],
    conversation_history: list[ChatHistoryMessage] | None = None,
    runtime_settings: RuntimeSettingsRead | None = None,
) -> RuntimeRunRequest:
    versions = await RunService(session).load_runtime_versions(selected_version_ids)
    links = list(
        (
            await session.scalars(
                select(AgentRunAgent).where(AgentRunAgent.run_id == run.id)
            )
        ).all()
    )
    snapshots = {link.agent_version_id: link.snapshot_json for link in links}
    files = PromptFileService()
    runtime_versions = []
    for version in versions:
        runtime_model = snapshots.get(version.id, {}).get("runtime_model", {})
        runtime_versions.append(
            RuntimeAgentVersion(
                agent_id=version.agent_id,
                version_id=version.id,
                name=version.agent.name,
                short_description=version.agent.short_description,
                long_description=version.agent.long_description,
                system_prompt=files.read_version_system_prompt(version),
                model_provider=version.model_provider,
                model_name=version.model_name,
                temperature=version.temperature,
                max_output_tokens=version.max_output_tokens,
                effective_model_provider=runtime_model.get("effective_model_provider"),
                effective_model_name=runtime_model.get("effective_model_name"),
                effective_temperature=runtime_model.get("effective_temperature"),
                effective_max_output_tokens=runtime_model.get("effective_max_output_tokens"),
                effective_base_url=runtime_model.get("effective_base_url", ""),
                effective_api_key_env_name=runtime_model.get("effective_api_key_env_name", ""),
                effective_api_key_value=runtime_model.get("effective_api_key_value", ""),
                runtime_model_profile_id=runtime_model.get("runtime_model_profile_id"),
                runtime_model_profile_name=runtime_model.get("runtime_model_profile_name"),
                model_override_applied=runtime_model.get("model_override_applied", False),
                model_override_reason=runtime_model.get("model_override_reason", "no_active_profile"),
                prompt_assets=[
                    files.read_prompt_asset(asset)
                    for asset in version.prompt_assets
                    if (asset.usage_mode or "prompt_context") == "prompt_context"
                ],
                tools=[
                    RuntimeTool(
                        id=tool.id,
                        name=tool.name,
                        description=tool.description,
                        tool_type=tool.tool_type,
                        execution_strategy=tool.execution_strategy,
                        group_name=tool.group_name or "기본",
                        script_code=tool.script_code,
                        timeout_seconds=tool.timeout_seconds,
                        input_schema_json=tool.input_schema_json,
                        package_names=tool.package_names or [],
                    )
                    for tool in version.tools
                    if tool.status == "active"
                ],
            )
        )
    return RuntimeRunRequest(
        run_id=run.id,
        user_id=run.user_id,
        input_message=run.input_message,
        execution_mode=run.execution_mode,
        selected_agent_versions=runtime_versions,
        conversation_history=conversation_history or [],
        runtime_settings=runtime_settings.model_dump() if runtime_settings else {},
    )


async def create_streaming_response(
    payload: UnifiedRunStreamRequest,
    request: Request,
    session: AsyncSession,
    user: User,
) -> StreamingResponse:
    service = RunService(session)
    request_id = get_request_id(request)
    selected_version_ids = await service.resolve_published_version_ids(
        payload.selected_agent_ids,
        payload.selected_agent_version_ids,
        user=user,
    )
    execution_mode = service.effective_execution_mode(selected_version_ids)
    chat_session = await service.create_or_get_run_session(user, payload.session_id, request_id)
    run = await service.create_run(
        user,
        chat_session.id,
        payload.input_message,
        selected_version_ids,
        execution_mode,
        request_id,
    )
    runtime_settings = await SystemSettingsService(session).get_runtime_settings()
    history = [
        ChatHistoryMessage(**item)
        for item in await service.list_recent_history(
            chat_session.id,
            exclude_run_id=run.id,
            turns=runtime_settings.chat_history_turns,
        )
    ]
    runtime_payload = await build_runtime_payload(
        session,
        run,
        selected_version_ids,
        history,
        runtime_settings=runtime_settings,
    )

    async def event_stream():
        async for chunk in RuntimeClient().stream_run(runtime_payload):
            if await request.is_disconnected():
                break
            yield chunk

    return StreamingResponse(event_stream(), media_type="text/event-stream", headers=SSE_HEADERS)


@router.post("/api/chat/runs/stream")
async def stream_unified_chat_run(
    payload: UnifiedRunStreamRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> StreamingResponse:
    return await create_streaming_response(payload, request, session, user)


@router.post("/api/chat-sessions/{session_id}/runs/stream")
async def stream_chat_run(
    session_id: str,
    payload: RunStreamRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> StreamingResponse:
    unified = UnifiedRunStreamRequest(
        session_id=session_id,
        input_message=payload.input_message,
        selected_agent_version_ids=payload.selected_agent_version_ids,
        execution_mode=payload.execution_mode,
    )
    return await create_streaming_response(unified, request, session, user)


@router.get("/api/runs/{run_id}/trace", response_model=RunTrace)
async def get_run_trace(
    run_id: str,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> RunTrace:
    repo = RunRepository(session)
    run = await repo.get_run(run_id)
    if run is None or run.user_id != user.id:
        raise ApiError("not_found", "Run not found", status.HTTP_404_NOT_FOUND)
    return RunTrace(run=run, agents=await repo.list_agents(run_id), steps=await repo.list_steps(run_id))
