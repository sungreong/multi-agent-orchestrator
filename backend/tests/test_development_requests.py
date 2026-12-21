import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.routes.development_requests import router
from app.core.database import get_session
from app.core.errors import register_exception_handlers
from app.core.security import create_access_token
from app.schemas.agent import AgentCreate
from app.services.agent_service import AgentService


@pytest.mark.asyncio
async def test_request_access_transitions_and_conflicts(session, scenario_users):
    owner, admin = scenario_users
    agent = await AgentService(session).create_agent(
        owner, AgentCreate(name="테스트 안내", short_description="업무 안내",
                           system_prompt="Answer with examples from the available files."), "create")
    app = FastAPI()
    register_exception_handlers(app)
    app.include_router(router)
    app.dependency_overrides[get_session] = lambda: session
    path = "/api/development-requests"
    queue = "/api/admin/development-requests"
    body = {"version_id": agent.versions[0].id, "title": "근거 표시", "body": "조항도 표시해 주세요."}
    user = {"Authorization": "Bearer " + create_access_token(owner)}
    operator = {"Authorization": "Bearer " + create_access_token(admin)}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.post(path, json=body, headers=operator)).status_code == 404
        assert (await client.post(path, json={**body, "title": " "}, headers=user)).status_code == 422
        response = await client.post(path, json=body, headers=user)
        assert response.status_code == 201, response.text
        item = queue + "/" + response.json()["id"]
        assert (await client.get(path, headers=operator)).json() == []
        assert (await client.get(queue, headers=user)).status_code == 403
        assert (await client.get(queue + "/count", headers=operator)).json() == 1
        assert (await client.get(queue, headers=operator)).json()[0]["title"] == body["title"]

        async def change(action, rev, code=200, actor=operator, **fields):
            res = await client.patch(item, json=dict(action=action, revision=rev, **fields), headers=actor)
            assert res.status_code == code, res.text
            return res.json()

        await change("start", 1, 403, actor=user)
        await change("assign", 1, 400, assignee_id=owner.id)
        await change("complete", 1, 409, note="invalid")
        assert (await change("start", 1))["assignee_id"] == admin.id
        await change("reject", 1, 409, note="stale")
        await change("note", 2, note="작업 중")
        await change("complete", 3, 400)
        await change("complete", 3, note="조항 표시 완료")
        result = (await client.get(path, headers=user)).json()[0]
        assert result["status"] == "done"
        assert [e["note"] for e in result["events"]] == ["", "작업 중", "조항 표시 완료"]
        assert (await change("reopen", 4, note="재검토"))["assignee"] is None
        await change("assign", 5, assignee_id=admin.id)
        await change("reject", 6, note="추가 정보 필요")
        assert (await client.get(queue + "/count", headers=operator)).json() == 0
