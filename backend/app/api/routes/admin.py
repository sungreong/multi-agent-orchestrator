from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_session
from app.core.errors import ApiError
from app.core.security import OPERATION_ROLES, get_request_id, require_admin, require_operator
from app.models.agent import Agent, AgentVersion, PublishRequest
from app.models.guardrail import GuardrailReport
from app.models.tool import AgentVersionTool
from app.models.user import User
from app.repositories.agent_repository import AgentRepository
from app.schemas.admin import (
    AgentDbRow,
    AgentToolDbRow,
    AgentVersionDbRow,
    GuardrailReportRead,
    PromptAssetDbRow,
    PublishRequestDetail,
    PublishRequestRead,
    ReviewRequest,
)
from app.schemas.agent import AgentCreate, AgentDraftUpdate, AgentRead
from app.schemas.auth import (
    PasswordResetRead,
    SignupRequestApprove,
    SignupRequestRead,
    SignupRequestReject,
    UserCreate,
    UserDeactivate,
    UserRead,
    UserUpdate,
)
from app.schemas.model_profile import (
    ModelProfileCreate,
    ModelProfileRead,
    ModelProfileTestRead,
    ModelProfileTestRequest,
    ModelProfileUpdate,
)
from app.schemas.system_setting import RuntimeSettingsRead, RuntimeSettingsUpdate
from app.schemas.tool import (
    ToolCreate,
    ToolExecutionBackendHealth,
    ToolExecutionSmokeRequest,
    ToolRead,
    ToolRuntimeInfo,
    ToolScriptValidationRequest,
    ToolScriptValidationResult,
    ToolTestRequest,
    ToolTestResult,
    ToolUpdate,
)
from app.services import release_models
from app.services.agent_service import AgentService
from app.services.model_profile_service import ModelProfileService
from app.services.publish_service import PublishService
from app.services.signup_request_service import SignupRequestService
from app.services.system_settings_service import SystemSettingsService
from app.services.tool_service import ToolService
from app.services.user_service import UserService

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/settings/runtime", response_model=RuntimeSettingsRead)
async def get_admin_runtime_settings(
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
) -> RuntimeSettingsRead:
    return await SystemSettingsService(session).get_runtime_settings()


@router.patch("/settings/runtime", response_model=RuntimeSettingsRead)
async def update_admin_runtime_settings(
    payload: RuntimeSettingsUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> RuntimeSettingsRead:
    return await SystemSettingsService(session).update_runtime_settings(
        admin,
        payload,
        get_request_id(request),
    )


@router.get("/users", response_model=list[UserRead])
async def list_users(
    role: str | None = None,
    status: str | None = None,
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
) -> list[User]:
    return await UserService(session).list_users(role=role, status_value=status)


@router.get("/users/{user_id}", response_model=UserRead)
async def get_user(
    user_id: str,
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
) -> User:
    return await UserService(session).get_user(user_id)


@router.post("/users", response_model=UserRead)
async def create_user(
    payload: UserCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> User:
    return await UserService(session).create_user(admin, payload, get_request_id(request))


@router.patch("/users/{user_id}", response_model=UserRead)
async def update_user(
    user_id: str,
    payload: UserUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> User:
    return await UserService(session).update_user(admin, user_id, payload, get_request_id(request))


@router.post("/users/{user_id}/deactivate", response_model=UserRead)
async def deactivate_user(
    user_id: str,
    payload: UserDeactivate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> User:
    return await UserService(session).deactivate_user(admin, user_id, payload, get_request_id(request))


@router.post("/users/{user_id}/reactivate", response_model=UserRead)
async def reactivate_user(
    user_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> User:
    return await UserService(session).reactivate_user(admin, user_id, get_request_id(request))


@router.delete("/users/{user_id}", response_model=UserRead)
async def delete_user(
    user_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> User:
    return await UserService(session).deactivate_user(
        admin, user_id, UserDeactivate(reason="Deleted by admin"), get_request_id(request)
    )


@router.post("/users/{user_id}/password-reset", response_model=PasswordResetRead)
async def request_password_reset(
    user_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> PasswordResetRead:
    return await UserService(session).request_password_reset(admin, user_id, get_request_id(request))


@router.get("/signup-requests", response_model=list[SignupRequestRead])
async def list_signup_requests(
    status: str | None = None,
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
):
    return await SignupRequestService(session).list_requests(status)


@router.post("/signup-requests/{request_id}/approve", response_model=SignupRequestRead)
async def approve_signup_request(
    request_id: str,
    payload: SignupRequestApprove,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await SignupRequestService(session).approve(
        admin,
        request_id,
        payload,
        get_request_id(request),
    )


@router.post("/signup-requests/{request_id}/reject", response_model=SignupRequestRead)
async def reject_signup_request(
    request_id: str,
    payload: SignupRequestReject,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await SignupRequestService(session).reject(
        admin,
        request_id,
        payload,
        get_request_id(request),
    )


@router.get("/tools", response_model=list[ToolRead])
async def list_tools(
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
):
    return await ToolService(session).list_tools()


@router.get("/tools/runtime-info", response_model=ToolRuntimeInfo)
async def tool_runtime_info(
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return ToolService(session).tool_runtime_info(admin)


@router.post("/tools/validate-script", response_model=ToolScriptValidationResult)
async def validate_tool_script(
    payload: ToolScriptValidationRequest,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ToolService(session).validate_tool_script(
        admin,
        payload.script_code,
        payload.package_names,
    )


@router.get("/tools/execution-backend/health", response_model=ToolExecutionBackendHealth)
async def tool_execution_backend_health(
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ToolService(session).execution_backend_health(admin)


@router.post("/tools/execution-backend/smoke-test", response_model=ToolTestResult)
async def smoke_test_tool_execution_backend(
    payload: ToolExecutionSmokeRequest,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ToolService(session).smoke_test_execution_backend(admin, payload)


@router.get("/tools/{tool_id}", response_model=ToolRead)
async def get_tool(
    tool_id: str,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ToolService(session).get_tool(admin, tool_id)


@router.post("/tools", response_model=ToolRead)
async def create_tool(
    payload: ToolCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ToolService(session).create_tool(admin, payload, get_request_id(request))


@router.patch("/tools/{tool_id}", response_model=ToolRead)
async def update_tool(
    tool_id: str,
    payload: ToolUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ToolService(session).update_tool(admin, tool_id, payload, get_request_id(request))


@router.delete("/tools/{tool_id}", response_model=ToolRead)
async def delete_tool(
    tool_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ToolService(session).delete_tool(admin, tool_id, get_request_id(request))


@router.post("/tools/{tool_id}/test", response_model=ToolTestResult)
async def test_tool(
    tool_id: str,
    payload: ToolTestRequest,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ToolService(session).test_tool(admin, tool_id, payload)


@router.get("/model-profiles", response_model=list[ModelProfileRead])
async def list_model_profiles(
    include_deleted: bool = False,
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
):
    return await ModelProfileService(session).list_profiles(include_deleted=include_deleted)


@router.post("/model-profiles", response_model=ModelProfileRead)
async def create_model_profile(
    payload: ModelProfileCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ModelProfileService(session).create_profile(admin, payload, get_request_id(request))


@router.post("/model-profiles/test", response_model=ModelProfileTestRead)
async def test_model_profile(
    payload: ModelProfileTestRequest,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ModelProfileService(session).test_profile(admin, payload)


@router.patch("/model-profiles/{profile_id}", response_model=ModelProfileRead)
async def update_model_profile(
    profile_id: str,
    payload: ModelProfileUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ModelProfileService(session).update_profile(
        admin,
        profile_id,
        payload,
        get_request_id(request),
    )


@router.post("/model-profiles/{profile_id}/activate", response_model=ModelProfileRead)
async def activate_model_profile(
    profile_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ModelProfileService(session).activate_profile(admin, profile_id, get_request_id(request))


@router.delete("/model-profiles/{profile_id}", response_model=ModelProfileRead)
async def delete_model_profile(
    profile_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
):
    return await ModelProfileService(session).delete_profile(admin, profile_id, get_request_id(request))


@router.get("/agents/db-rows", response_model=list[AgentDbRow])
async def list_agent_db_rows(
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
) -> list[AgentDbRow]:
    agents = list(
        (
            await session.scalars(
                select(Agent)
                .order_by(Agent.updated_at.desc())
                .options(
                    selectinload(Agent.versions).selectinload(AgentVersion.prompt_assets),
                    selectinload(Agent.versions)
                    .selectinload(AgentVersion.tool_links)
                    .selectinload(AgentVersionTool.tool),
                )
            )
        )
        .unique()
        .all()
    )
    rows: list[AgentDbRow] = []
    for agent in agents:
        rows.append(
            AgentDbRow(
                id=agent.id,
                owner_user_id=agent.owner_user_id,
                name=agent.name,
                visibility=agent.visibility,
                status=agent.status,
                current_published_version_id=agent.current_published_version_id,
                versions=[
                    AgentVersionDbRow(
                        id=version.id,
                        version_number=version.version_number,
                        lifecycle_status=version.lifecycle_status,
                        model_provider=version.model_provider,
                        model_name=version.model_name,
                        temperature=version.temperature,
                        max_output_tokens=version.max_output_tokens,
                        system_prompt_ref_id=version.system_prompt_ref_id,
                        system_prompt_path=version.system_prompt_path,
                        system_prompt_preview=version.system_prompt,
                        prompt_assets=[
                            PromptAssetDbRow(
                                id=asset.id,
                                file_name=asset.file_name,
                                file_type=asset.file_type,
                                source_type=asset.source_type,
                                usage_mode=asset.usage_mode,
                                content_ref_id=asset.content_ref_id,
                                content_path=asset.content_path,
                                content_preview=asset.content_text,
                                file_size=asset.file_size,
                                sort_order=asset.sort_order,
                            )
                            for asset in version.prompt_assets
                        ],
                        tools=[
                            AgentToolDbRow(
                                tool_id=link.tool_id,
                                name=link.tool.name if link.tool else "",
                                status=link.tool.status if link.tool else "missing",
                                sort_order=link.sort_order,
                            )
                            for link in version.tool_links
                        ],
                    )
                    for version in sorted(agent.versions, key=lambda item: item.version_number)
                ],
            )
        )
    return rows


@router.get("/agents", response_model=list[AgentRead])
async def list_admin_agents(
    include_archived: bool = False,
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_admin),
) -> list[Agent]:
    return await AgentRepository(session).list_all(include_archived=include_archived)


@router.post("/agents", response_model=AgentRead)
async def create_official_agent(
    payload: AgentCreate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> Agent:
    agent = await PublishService(session).create_official_agent(admin, payload, get_request_id(request))
    return await AgentRepository(session).get_agent(agent.id) or agent


@router.get("/agents/{agent_id}", response_model=AgentRead)
async def get_admin_agent(
    agent_id: str,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> Agent:
    return await AgentService(session).require_agent_access(admin, agent_id)


@router.patch("/agents/{agent_id}", response_model=AgentRead)
async def update_admin_agent(
    agent_id: str,
    payload: AgentDraftUpdate,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> Agent:
    return await AgentService(session).update_draft(admin, agent_id, payload, get_request_id(request))


@router.delete("/agents/{agent_id}", response_model=AgentRead)
async def delete_admin_agent(
    agent_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> Agent:
    return await AgentService(session).archive_agent(admin, agent_id, get_request_id(request))


@router.get("/assignees")
async def list_assignees(session: AsyncSession = Depends(get_session), _user: User = Depends(require_operator)):
    rows = await session.execute(select(User.id, User.display_name, User.role)
        .where(User.role.in_(OPERATION_ROLES), User.status == "active").order_by(User.display_name))
    return [dict(row) for row in rows.mappings()]


@router.get("/review-labels")
async def review_labels(session: AsyncSession = Depends(get_session), _user: User = Depends(require_operator)):
    rows = await session.execute(select(AgentVersion.id, Agent.name, AgentVersion.version_number, User.display_name)
        .select_from(PublishRequest).join(AgentVersion, AgentVersion.id == PublishRequest.agent_version_id)
        .join(Agent, Agent.id == PublishRequest.agent_id).join(User, User.id == PublishRequest.requested_by))
    return {vid: {"label": f"{name} v{number}", "requester": person} for vid, name, number, person in rows}


@router.get("/publish-requests", response_model=list[PublishRequestRead])
async def list_publish_requests(
    status: str | None = None,
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_operator),
) -> list[PublishRequest]:
    return await AgentRepository(session).list_publish_requests(status)


@router.get("/publish-requests/{request_id}", response_model=PublishRequestDetail)
async def get_publish_request(
    request_id: str,
    session: AsyncSession = Depends(get_session),
    _admin: User = Depends(require_operator),
) -> PublishRequestDetail:
    publish_request = await session.get(PublishRequest, request_id)
    if publish_request is None:
        raise ApiError("not_found", "Publish request not found")
    agent = await session.scalar(
        select(Agent)
        .where(Agent.id == publish_request.agent_id)
        .execution_options(populate_existing=True)
        .options(
            selectinload(Agent.versions).selectinload(AgentVersion.prompt_assets),
            selectinload(Agent.versions)
            .selectinload(AgentVersion.tool_links)
            .selectinload(AgentVersionTool.tool),
        )
    )
    reports = list(
        (
            await session.scalars(
                select(GuardrailReport).where(GuardrailReport.target_id == publish_request.agent_version_id)
            )
        ).all()
    )
    review_agent = AgentRead.model_validate(agent)
    if _admin.role == "operator":
        allowed = {publish_request.agent_version_id, agent.current_published_version_id}
        review_agent.versions = [v for v in review_agent.versions if v.id in allowed]
    return PublishRequestDetail(
        request=PublishRequestRead.model_validate(publish_request),
        agent=review_agent,
        guardrail_reports=[GuardrailReportRead.model_validate(report) for report in reports],
    )


ReleaseSession = Annotated[AsyncSession, Depends(get_session)]
ReleaseAdmin = Annotated[User, Depends(require_admin)]


class BatchReview(ReviewRequest):
    ids: list[str]


@router.post("/publish-requests/approve-batch", response_model=list[PublishRequestRead])
async def approve_batch(payload: BatchReview, request: Request, session: ReleaseSession, admin: Annotated[User, Depends(require_operator)]):
    return await PublishService(session).approve_many(admin, payload.ids, payload.comment, get_request_id(request))


@router.get("/release-models")
async def release_pins(session: ReleaseSession, admin: ReleaseAdmin):
    return await release_models.current_pins(session)


@router.put("/release-models")
async def change_release_models(
    payload: release_models.Change, request: Request, session: ReleaseSession, admin: ReleaseAdmin
):
    await release_models.change(session, admin, payload, get_request_id(request))
    return {"changed": len(payload.versions)}


@router.post("/publish-requests/{request_id}/approve", response_model=PublishRequestRead)
async def approve_publish_request(
    request_id: str,
    payload: ReviewRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_operator),
) -> PublishRequest:
    return await PublishService(session).approve(admin, request_id, payload.comment, get_request_id(request))


@router.post("/publish-requests/{request_id}/reject", response_model=PublishRequestRead)
async def reject_publish_request(
    request_id: str,
    payload: ReviewRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_operator),
) -> PublishRequest:
    return await PublishService(session).reject(admin, request_id, payload.comment, get_request_id(request))


@router.post("/agents/{agent_id}/disable", response_model=AgentRead)
async def disable_agent(
    agent_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> Agent:
    agent = await PublishService(session).disable_agent(admin, agent_id, get_request_id(request))
    return await AgentRepository(session).get_agent(agent.id) or agent


@router.post("/agents/{agent_id}/reactivate", response_model=AgentRead)
async def reactivate_agent(
    agent_id: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    admin: User = Depends(require_admin),
) -> Agent:
    agent = await PublishService(session).reactivate_agent(admin, agent_id, get_request_id(request))
    return await AgentRepository(session).get_agent(agent.id) or agent
