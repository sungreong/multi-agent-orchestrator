import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.routes import development_requests, request_board
from app.core.database import get_session
from app.core.errors import register_exception_handlers
from app.core.security import create_access_token
from app.models.user import User
from app.schemas.agent import AgentCreate
from app.services.agent_service import AgentService
from app.services.publish_service import PublishService


@pytest.mark.asyncio
async def test_public_summary_reactions_inquiries_and_alerts(session, scenario_users):
    owner, admin = scenario_users
    reader = User(email="board@example.com", display_name="독자", role="user")
    other = User(email="third@example.com", display_name="다른 사용자", role="user")
    session.add_all([reader, other])
    await session.commit()
    service = AgentService(session)
    agent = await service.create_agent(owner, AgentCreate(
        name="개인용 이름", short_description="안내",
        system_prompt="Answer with examples from the available files."), "new")
    draft = agent.versions[0]
    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(development_requests.router)
    app.include_router(request_board.router)
    app.dependency_overrides[get_session] = lambda: session
    path = "/api/development-requests"
    board = "/api/request-board"
    admin_path = "/api/admin/development-requests/"
    alerts = board + "/notifications"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        async def call(actor, method, url, code=200, **payload):
            r = await client.request(method, url, headers={"Authorization": "Bearer " + create_access_token(actor)},
                                     json=payload or None)
            assert r.status_code == code, r.text
            return r.json()

        body = dict(title="문서 요청", body="비밀 문서", version_id=draft.id)
        private = await call(owner, "POST", path, 201, **body)
        public = await call(owner, "POST", path, 201, **body, public_summary="요약만", category="feature")
        item = board + "/" + public["id"]
        hidden = board + "/" + private["id"]
        assert await call(reader, "GET", path) == []
        assert len(await call(owner, "GET", path)) == 2
        await call(reader, "POST", hidden + "/comments", 404, body="불가")
        await call(reader, "PUT", hidden + "/reaction", 404, kind="liked", enabled=True)
        await call(reader, "PUT", hidden + "/view", 404)
        await call(reader, "PUT", item + "/view")
        await call(reader, "PUT", item + "/view")
        await call(other, "PUT", item + "/view")
        for kind in ["liked", "liked", "watching"]:
            await call(reader, "PUT", item + "/reaction", kind=kind, enabled=True)
        await call(reader, "POST", item + "/comments", 201, body="추가 기능")
        assert (await call(owner, "GET", item + "/comments"))[0]["body"] == "추가 기능"
        assert await call(reader, "GET", alerts) == []
        endpoint = admin_path + public["id"]
        await call(admin, "PATCH", endpoint, action="start", revision=1, note="비밀 메모")
        await call(admin, "PATCH", endpoint, action="plan", revision=2, progress=45, due_date="2027-01-15")
        rows = await call(reader, "GET", board)
        assert len(rows) == 1 and rows[0]["likes"] == 1 and rows[0]["comments"] == 1
        assert rows[0]["views"] == 2 and rows[0]["viewed"] and rows[0]["last_comment_at"]
        assert rows[0]["category"] == "feature" and "priority" not in rows[0]
        admin_public = next(t for t in await call(admin, "GET", admin_path.rstrip("/")) if t["id"] == public["id"])
        assert admin_public["likes"] == 1 and admin_public["views"] == 2
        assert admin_public["last_comment_at"] == rows[0]["last_comment_at"]
        assert rows[0]["progress"] == 45 and rows[0]["watching"]
        assert all(term not in str(rows) for term in ["비밀", "개인용 이름", "version_id", "events", "body"])
        assert (await call(reader, "GET", alerts))[0]["scope"] == "watch"
        await call(reader, "PUT", item + "/seen/2")
        assert await call(reader, "GET", alerts) == []
        ask = board + "/questions/" + agent.id
        await call(reader, "POST", ask, 409, **body)
        req = await service.create_publish_request(owner, agent.id, "request")
        await PublishService(session).approve(admin, req.id, "ok", "approve")
        body.update(version_id=agent.current_published_version_id, title="비공개 문의")
        await call(admin, "PATCH", endpoint, 400, action="complete", revision=3, note="done", release_id=draft.id)
        linked = await call(admin, "PATCH", endpoint, action="complete", revision=3, note="done",
                            release_id=agent.current_published_version_id)
        assert linked["progress"] == 100 and linked["release"].startswith("개인용 이름 v")
        question = await call(reader, "POST", ask, 201, **body)
        assert question["category"] == "question"
        priority_url = admin_path + private["id"]
        await call(reader, "PATCH", priority_url, 403, action="priority", priority="urgent", revision=1)
        changed = await call(admin, "PATCH", priority_url, action="priority", priority="urgent", revision=1)
        assert changed["priority"] == "urgent" and changed["status"] == "open"
        assert question["recipient_id"] == owner.id
        assert (await call(owner, "GET", alerts))[0]["scope"] == "received"
        assert (await call(owner, "GET", board + "/received"))[0]["id"] == question["id"]
        assert await call(other, "GET", board + "/received") == []
        assert await call(other, "GET", alerts) == []
        assert "비공개 문의" not in str(await call(other, "GET", board))
        reply = board + "/" + question["id"] + "/reply"
        await call(other, "POST", reply, 404, body="답변", revision=1)
        await call(owner, "POST", reply, body="제작자 답변", revision=1)
        await call(owner, "POST", reply, 409, body="중복", revision=1)
        assert any(a["scope"] == "mine" for a in await call(reader, "GET", alerts))
        assert (await call(reader, "GET", path))[0]["events"][0]["note"] == "제작자 답변"
