from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette import status

from app.core.database import get_session
from app.core.errors import ApiError
from app.core.security import get_current_user, get_request_id
from app.models.agent import PublishRequest
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.admin import PublishRequestRead
from app.schemas.agent import (
    AgentCloneRequest,
    AgentCreate,
    AgentDraftFromVersionRequest,
    AgentDraftRestoreRequest,
    AgentDraftUpdate,
    AgentRead,
    CompiledPromptPreview,
    DocumentLabels,
    GrepSearchRequest,
    GrepSearchResponse,
    PromptAssetModeUpdate,
    PromptAssetRead,
    PromptAssetTextCreate,
    PublishRequestCreate,
    RagIndexStatus,
    RagSearchRequest,
    RagSearchResponse,
    TestRunRequest,
)
from app.schemas.common import MessageResponse
from app.schemas.tool import AgentToolAssignment
from app.services.agent_clone_service import AgentCloneService
from app.services.agent_service import AgentService
from app.services.prompt_compile_service import PromptCompileService
from app.services.prompt_file_service import PromptFileService
from app.services.system_settings_service import SystemSettingsService
from app.services.tool_service import ToolService

router = APIRouter(prefix="/api/agents", tags=["agents"])


@router.post("", response_model=AgentRead)
async def create_agent(
    payload: AgentCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> AgentRead:
    return await AgentService(session).create_agent(user, payload, get_request_id(request))


@router.post("/{agent_id}/clone", response_model=AgentRead)
async def clone_agent(
    agent_id: str,
    payload: AgentCloneRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> AgentRead:
    return await AgentCloneService(session).clone_agent(user, agent_id, payload, get_request_id(request))


@router.post("/{agent_id}/draft-from-version", response_model=AgentRead)
async def create_draft_from_version(
    agent_id: str,
    payload: AgentDraftFromVersionRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> AgentRead:
    return await AgentCloneService(session).create_draft_from_version(
        user,
        agent_id,
        payload,
        get_request_id(request),
    )


@router.get("/mine", response_model=list[AgentRead])
async def list_mine(
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> list:
    return await AgentRepository(session).list_mine(user.id)


@router.get("/mine/publish-requests", response_model=list[PublishRequestRead])
async def my_publish_requests(
    session: Annotated[AsyncSession, Depends(get_session)], user: Annotated[User, Depends(get_current_user)]
):
    stmt = select(PublishRequest).where(PublishRequest.requested_by == user.id).order_by(PublishRequest.created_at.desc())
    return list(await session.scalars(stmt))


@router.get("/{agent_id}", response_model=AgentRead)
async def get_agent(
    agent_id: str,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await AgentService(session).require_agent_access(user, agent_id)


@router.patch("/{agent_id}/draft", response_model=AgentRead)
async def update_draft(
    agent_id: str,
    payload: AgentDraftUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await AgentService(session).update_draft(user, agent_id, payload, get_request_id(request))


@router.post("/{agent_id}/draft/restore", response_model=AgentRead)
async def restore_draft_from_version(
    agent_id: str,
    payload: AgentDraftRestoreRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await AgentService(session).restore_draft_from_version(
        user,
        agent_id,
        payload.source_version_id,
        get_request_id(request),
    )


@router.delete("/{agent_id}", response_model=AgentRead)
async def delete_agent(
    agent_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await AgentService(session).archive_agent(user, agent_id, get_request_id(request))


@router.post("/{agent_id}/prompt-assets", response_model=PromptAssetRead)
async def upload_prompt_asset(
    agent_id: str,
    request: Request,
    file: UploadFile = File(...),
    usage_mode: str = Form("rag"),
    version_tag: Annotated[str, Form(max_length=50)] = "",
    keywords: Annotated[list[str] | None, Form()] = None,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    raw = await file.read()
    settings = await SystemSettingsService(session).get_runtime_settings()
    if len(raw) > settings.max_prompt_asset_bytes:
        raise ApiError("asset_too_large", "Prompt asset exceeds byte limit")
    try:
        content = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ApiError("invalid_asset_encoding", "Prompt assets must be UTF-8 text") from exc
    try:
        labels = DocumentLabels(version_tag=version_tag, keywords=keywords or [])
    except ValueError as exc:
        raise ApiError("invalid_labels", "키워드는 최대 20개, 각각 40자까지 입력하세요.") from exc
    return await AgentService(session).upload_prompt_asset(
        user,
        agent_id,
        file.filename or "prompt.txt",
        content,
        get_request_id(request),
        usage_mode=usage_mode,
        labels=labels,
    )


@router.post("/{agent_id}/prompt-assets/text", response_model=PromptAssetRead)
async def create_text_prompt_asset(
    agent_id: str,
    payload: PromptAssetTextCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await AgentService(session).create_text_prompt_asset(
        user,
        agent_id,
        payload.title,
        payload.file_type,
        payload.content,
        payload.usage_mode,
        get_request_id(request),
        labels=payload.labels,
    )


@router.patch("/{agent_id}/prompt-assets/{asset_id}/mode", response_model=PromptAssetRead)
async def update_prompt_asset_mode(
    agent_id: str,
    asset_id: str,
    payload: PromptAssetModeUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await AgentService(session).update_prompt_asset_mode(
        user, agent_id, asset_id, payload.usage_mode, get_request_id(request)
    )


@router.post("/{agent_id}/prompt-assets/{asset_id}/use-as-system-prompt", response_model=AgentRead)
async def use_prompt_asset_as_system_prompt(
    agent_id: str,
    asset_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await AgentService(session).use_prompt_asset_as_system_prompt(
        user, agent_id, asset_id, get_request_id(request)
    )


@router.post("/{agent_id}/rag/reindex", response_model=RagIndexStatus)
async def rebuild_rag_index(
    agent_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    version, chunk_count = await AgentService(session).rebuild_rag_index(
        user, agent_id, get_request_id(request)
    )
    return RagIndexStatus(agent_id=agent_id, version_id=version.id, chunk_count=chunk_count)


@router.post("/{agent_id}/rag/search", response_model=RagSearchResponse)
async def search_rag(
    agent_id: str,
    payload: RagSearchRequest,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    version, matches = await AgentService(session).search_rag(
        user,
        agent_id,
        payload.query,
        version_id=payload.version_id,
        top_k=payload.top_k,
        prompt_asset_ids=payload.prompt_asset_ids,
    )
    return RagSearchResponse(
        agent_id=agent_id,
        version_id=version.id,
        query=payload.query,
        top_k=payload.top_k,
        matches=[
            {
                "prompt_asset_id": item.prompt_asset_id,
                "file_name": item.file_name,
                "chunk_index": item.chunk_index,
                "score": round(item.score, 4),
                "content": item.content,
            }
            for item in matches
        ],
    )


@router.post("/{agent_id}/grep/search", response_model=GrepSearchResponse)
async def search_grep(
    agent_id: str,
    payload: GrepSearchRequest,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    version, matches, keywords, next_offset = await AgentService(session).search_markdown_grep(
        user,
        agent_id,
        payload.query,
        version_id=payload.version_id,
        prompt_asset_ids=payload.prompt_asset_ids,
        context_mode=payload.context_mode,
        match_mode=payload.match_mode,
        context_lines=payload.context_lines,
        max_results=payload.max_results,
        offset=payload.offset,
    )
    return GrepSearchResponse(
        next_offset=next_offset,
        agent_id=agent_id,
        version_id=version.id,
        query=payload.query,
        keywords=keywords,
        matches=[
            {
                "prompt_asset_id": item.prompt_asset_id,
                "file_name": item.file_name,
                "file_path": item.file_path,
                "start_line": item.start_line,
                "end_line": item.end_line,
                "heading_path": item.heading_path,
                "matched_lines": item.matched_lines,
                "matched_keywords": item.matched_keywords,
                "excerpt": item.excerpt,
            }
            for item in matches
        ],
    )


@router.put("/{agent_id}/tools", response_model=AgentRead)
async def assign_agent_tools(
    agent_id: str,
    payload: AgentToolAssignment,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await ToolService(session).assign_tools_to_agent_draft(
        user, agent_id, payload, get_request_id(request)
    )


@router.get("/{agent_id}/compiled-preview", response_model=CompiledPromptPreview)
async def compiled_preview(
    agent_id: str,
    version_id: str | None = None,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    service = AgentService(session)
    agent = await service.require_agent_access(user, agent_id)
    if version_id:
        version = await service.repo.get_version(version_id)
        if version is None or version.agent_id != agent_id:
            raise ApiError("not_found", "Agent version not found", status.HTTP_404_NOT_FOUND)
    else:
        version = await service.repo.get_draft_version(agent_id)
        if version is None:
            version = max((item for item in agent.versions), key=lambda item: item.version_number)
    compiled = PromptCompileService().compile(version)
    return CompiledPromptPreview(
        agent_id=agent_id,
        version_id=version.id,
        compiled_prompt=compiled,
        character_count=len(compiled),
        prompt_asset_count=len(version.prompt_assets),
    )


@router.post("/{agent_id}/test-run")
async def test_run(
    agent_id: str,
    payload: TestRunRequest,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> dict:
    return await AgentService(session).run_agent_test(
        user,
        agent_id,
        payload.input_message,
        payload.version_id,
        tool_ids=payload.tool_ids,
    )


@router.post("/{agent_id}/publish-requests", response_model=PublishRequestRead)
async def create_publish_request(
    agent_id: str,
    payload: PublishRequestCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    return await AgentService(session).create_publish_request(
        user, agent_id, get_request_id(request), payload.note, payload.documents,
        expected_draft_id=payload.expected_draft_id, expected_published_id=payload.expected_published_id,
    )


@router.get("/{agent_id}/versions/{version_id}/release-content")
async def release_content(
    agent_id: str,
    version_id: str,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> dict:
    if user.role == "operator":
        agent = await AgentRepository(session).get_agent(agent_id)
        if not agent:
            raise ApiError("not_found", "Agent not found", 404)
        if agent.owner_user_id != user.id and version_id != agent.current_published_version_id:
            submitted = await session.scalar(select(PublishRequest.id).where(
                PublishRequest.agent_id == agent_id, PublishRequest.agent_version_id == version_id,
            ))
            if not submitted:
                raise ApiError("forbidden", "검토 대상 버전만 확인할 수 있습니다.", 403)
    else:
        agent = await AgentService(session).require_agent_access(user, agent_id)
    version = next((item for item in agent.versions if item.id == version_id), None)
    if not version:
        raise ApiError("not_found", "검토할 버전이 없습니다.", 404)
    files = PromptFileService()
    return {
        "system_prompt": files.read_version_system_prompt(version),
        "documents": {asset.id: files.read_prompt_asset(asset) for asset in version.prompt_assets},
    }


@router.get("/{agent_id}/publish-requests", response_model=list[PublishRequestRead])
async def list_agent_publish_requests(
    agent_id: str,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
):
    await AgentService(session).require_agent_access(user, agent_id)
    stmt = select(PublishRequest).where(PublishRequest.agent_id == agent_id).order_by(PublishRequest.created_at.desc())
    return list((await session.scalars(stmt)).all())


@router.delete("/{agent_id}/publish-requests/pending", response_model=MessageResponse)
async def cancel_pending_publish_request(
    agent_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> MessageResponse:
    await AgentService(session).cancel_pending_publish_request(user, agent_id, get_request_id(request))
    return MessageResponse(message="Publish request cancelled")
