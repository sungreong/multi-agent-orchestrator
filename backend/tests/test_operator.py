import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.routes import admin, admin_observability, agents, development_requests
from app.core.database import get_session
from app.core.errors import register_exception_handlers
from app.core.security import create_access_token
from app.models.user import User
from app.schemas.agent import AgentCreate
from app.services.agent_service import AgentService


@pytest.mark.asyncio
async def test_operator_boundaries(session, scenario_users):
    creator, owner = scenario_users
    operator = User(email="ops@example.com", display_name="운영자", role="operator")
    session.add(operator)
    await session.commit()
    service = AgentService(session)
    agent = await service.create_agent(creator, AgentCreate(
        name="도우미", short_description="업무 안내", system_prompt="Answer using available documents."), "create")
    request = await service.create_publish_request(creator, agent.id, "submit")
    app = FastAPI()
    for module in (admin, admin_observability, agents, development_requests):
        app.include_router(module.router)
    app.dependency_overrides[get_session] = lambda: session
    register_exception_handlers(app)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test/api/admin/") as client:
        def auth(user):
            return {"Authorization": "Bearer " + create_access_token(user)}
        headers = auth(operator)
        for path in ["dashboard", "development-requests", "publish-requests", "assignees", "review-labels"]:
            assert (await client.get(path, headers=auth(creator))).status_code == 403
            res = await client.get(path, headers=headers)
            assert res.status_code == 200, res.text
            if path == "dashboard":
                assert not res.json()["audit_logs"] and not res.json()["recent_runs"]
            if path == "assignees":
                assert {u["id"] for u in res.json()} == {operator.id, owner.id}
                assert "email" not in res.text
        for path in ["users", "tools", "settings/runtime", "model-profiles", "agents", "audit-logs", "release-models"]:
            assert (await client.get(path, headers=headers)).status_code == 403, path
        change = "users/" + operator.id
        assert (await client.patch(change, headers=headers, json={"role": "admin"})).status_code == 403
        url = "publish-requests/" + request.id
        res = await client.get(url, headers=headers)
        assert [v["id"] for v in res.json()["agent"]["versions"]] == [request.agent_version_id]
        content = "http://test/api/agents/" + agent.id + "/versions/"
        draft = next(v for v in (await service.repo.get_agent(agent.id)).versions if v.id != request.agent_version_id)
        assert (await client.get(content + draft.id + "/release-content", headers=headers)).status_code == 403
        review = content + request.agent_version_id + "/release-content"
        assert (await client.get(review, headers=headers)).status_code == 200
        res = await client.post(url + "/approve", headers=headers, json={"comment": "검증 완료"})
        assert res.status_code == 200, res.text
        res = await client.patch(change, headers=auth(owner), json={"role": "user"})
        assert res.status_code == 200, res.text
        assert (await client.get("publish-requests", headers=headers)).status_code == 403
        assert (await client.patch(change, headers=auth(owner), json={"role": "operator"})).status_code == 200
