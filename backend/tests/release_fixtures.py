from sqlalchemy import select

from app.models.agent import PublishRequest
from app.models.user import User
from app.services.publish_service import PublishService


async def approve_pending(session, agent):
    reviewer = await session.scalar(select(User).where(User.email == "independent@example.test"))
    if not reviewer:
        reviewer = User(email="independent@example.test", display_name="검토 운영자", role="admin")
        session.add(reviewer)
        await session.flush()
    request = await session.scalar(select(PublishRequest).where(
        PublishRequest.agent_id == agent.id, PublishRequest.status == "pending",
    ))
    assert request and request.requested_by != reviewer.id
    await PublishService(session).approve(reviewer, request.id, "검증 완료", "independent-approval")
    return agent


async def approved_agent(session, *args, **kwargs):
    agent = await PublishService(session).create_official_agent(*args, **kwargs)
    assert agent.current_published_version_id is None
    return await approve_pending(session, agent)
