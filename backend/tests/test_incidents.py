import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.routes.incidents import router
from app.core.database import get_session
from app.core.errors import register_exception_handlers
from app.core.security import create_access_token
from app.models.chat import ChatSession
from app.models.run import AgentRun, AgentRunAgent, AgentRunStep
from app.models.user import User
from app.schemas.agent import AgentCreate
from app.services.agent_service import AgentService
from app.services.publish_service import PublishService


@pytest.mark.asyncio
@pytest.mark.parametrize("role", ["admin", "operator"])
async def test_incident_privacy_priority_release_confirmation(session, scenario_users, role):
    creator, admin = scenario_users
    admin.role = role
    reporter = User(email="reporter@example.com", display_name="신고자", role="user")
    other = User(email="other@example.com", display_name="제3자", role="user")
    session.add_all([reporter, other])
    await session.commit()
    agent = await AgentService(session).create_agent(creator, AgentCreate(
        name="안내 도우미", short_description="업무 안내", system_prompt="Answer using the available documents."), "new")

    async def release():
        req = await AgentService(session).create_publish_request(creator, agent.id, "submit")
        await PublishService(session).approve(admin, req.id, "ok", "approved")
        return req.agent_version_id

    version = await release()
    session.add(ChatSession(id="chat", owner_user_id=reporter.id))
    run = AgentRun(id="run", user_id=reporter.id, session_id="chat", input_message="비공개 질문", final_answer="비공개 답변")
    session.add(run)
    session.add(AgentRunAgent(run_id="run", agent_version_id=version, snapshot_json={
        "agent_name": agent.name, "purpose": "chat", "lifecycle_status": "published", "model_name": "model"}))
    session.add(AgentRunStep(run_id="run", step_type="tool_execution", agent_version_id=version,
                             metadata_json={"tool_name": "search", "input": "sensitive"}, output_text="sensitive"))
    await session.commit()
    app = FastAPI()
    app.include_router(router)
    register_exception_handlers(app)
    app.dependency_overrides[get_session] = lambda: session
    path = "/api/incidents"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        async def call(actor, method, url, code=200, **payload):
            r = await client.request(method, url, headers={"Authorization": "Bearer " + create_access_token(actor)},
                                     json=payload or None)
            assert r.status_code == code, r.text
            return r.json()

        body = dict(title="오답", description="신청일 계산 오류", category="answer", impact="팀", agent_id=agent.id,
                    version_id=version)
        await call(other, "GET", path + "/runs/run", 404)
        await call(other, "POST", path, 404, run_id="run", **body)
        await call(reporter, "POST", path, 404, run_id="run", **{**body, "version_id": "wrong"})
        issue = await call(reporter, "POST", path, 201, **body, run_id="run")
        url = path + "/" + issue["id"]
        assert await call(other, "GET", path) == []
        await call(other, "GET", url, 404)
        assert (await call(creator, "GET", path))[0]["unread"]
        await call(creator, "PUT", url + "/seen/1")
        assert not (await call(creator, "GET", path))[0]["unread"]
        detail = await call(admin, "GET", url)
        assert "비공개" not in str(detail) and "trace" not in detail["evidence"]
        assert detail["evidence"]["tools"] == ["search"]
        await call(creator, "PATCH", url, 403, revision=1, action="priority", priority="P1", note="test")
        await call(admin, "PATCH", url, 400, revision=1, action="priority", priority="P1")
        await call(admin, "PATCH", url, revision=1, action="priority", priority="P1", note="전사 영향")
        assert not (await call(admin, "GET", path))[0]["unread"]
        assert (await call(reporter, "GET", path))[0]["unread"]
        await call(admin, "PATCH", url, 409, revision=1, action="start")
        if role == "operator":
            await call(admin, "PATCH", url, 403, revision=2, action="internal", note="private")
        await call(admin, "PATCH", url, revision=2, action="team" if role == "operator" else "internal",
                   note="admin only")
        assert "admin only" not in str(await call(creator, "GET", url))
        assert "admin only" not in str(await call(reporter, "GET", url))
        assert "admin only" in str(await call(admin, "GET", url))
        if role == "admin":
            colleague = User(email="operator@example.com", display_name="운영자", role="operator")
            session.add(colleague)
            await session.commit()
            assert "admin only" not in str(await call(colleague, "GET", url))
        await call(admin, "PATCH", url, revision=3, action="start")
        detail = await call(reporter, "GET", url)
        assert detail["first_response_at"] and detail["priority"] == "P1"
        assert detail["events"][0]["before"] == "P3"
        fix = dict(action="resolve", note="조치", cause="원인", verification="테스트 완료")
        await call(admin, "PATCH", url, 409, revision=4, release_id=version, **fix)
        new_version = await release()
        await call(reporter, "POST", path, 409, **body)
        await call(admin, "PATCH", url, revision=4, release_id=new_version, **fix)
        await call(admin, "PATCH", url, 403, revision=5, action="confirm")
        await call(reporter, "PATCH", url, revision=5, action="reopen", note="다시 발생")
        await call(admin, "PATCH", url, revision=6, no_release=True, **fix)
        await call(reporter, "PATCH", url, revision=7, action="confirm")
        assert (await call(admin, "GET", url))["status"] == "closed"
        shared = await call(reporter, "POST", path, 201, **body, run_id="run", consent=True)
        result = await call(creator, "GET", path + "/" + shared["id"])
        assert result["evidence"]["answer"] == "비공개 답변"
        assert result["evidence"]["trace"] and "sensitive" not in str(result)
        notices = "/api/admin/service-notices"
        notice = dict(title="서비스 공지", body="점검 중", category="maintenance")
        await call(reporter, "POST", notices, 403, **notice)
        post = await call(admin, "POST", notices, 201, **notice)
        assert len(await call(other, "GET", "/api/service-notices")) == 1
        await call(admin, "DELETE", notices + "/" + post["id"])
        assert await call(other, "GET", "/api/service-notices") == []
