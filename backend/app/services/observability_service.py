from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.agent import Agent, AgentVersion, PublishRequest
from app.models.audit import AuditLog
from app.models.run import AgentRun, AgentRunAgent
from app.models.tool import Tool
from app.models.user import User
from app.schemas.observability import (
    AdminDashboardRead,
    AdminDashboardSummary,
    AdminRunAgentRead,
    AdminRunRead,
    AgentUsageBucketRead,
    AgentUsageRead,
    AuditLogRead,
)


class ObservabilityService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_dashboard(
        self,
        *,
        since_days: int,
        bucket: str,
        agent_id: str | None = None,
        status: str | None = None,
    ) -> AdminDashboardRead:
        since = self._since(since_days)
        rows = await self._run_agent_rows(since=since, agent_id=agent_id, status=status)
        recent_runs = self._build_recent_runs(rows, limit=20)
        summary = await self._build_summary(rows, since=since, since_days=since_days)
        return AdminDashboardRead(
            summary=summary,
            agent_usage=self._build_agent_usage(rows),
            buckets=self._build_buckets(rows, bucket),
            recent_runs=recent_runs,
            audit_logs=await self.list_audit_logs(since_days=since_days, limit=20),
        )

    async def list_audit_logs(
        self,
        *,
        since_days: int,
        action: str | None = None,
        entity_type: str | None = None,
        entity_id: str | None = None,
        actor_user_id: str | None = None,
        request_id: str | None = None,
        limit: int = 50,
    ) -> list[AuditLogRead]:
        stmt = select(AuditLog).where(AuditLog.created_at >= self._since(since_days))
        if action:
            stmt = stmt.where(AuditLog.action.contains(action))
        if entity_type:
            stmt = stmt.where(AuditLog.entity_type == entity_type)
        if entity_id:
            stmt = stmt.where(AuditLog.entity_id == entity_id)
        if actor_user_id:
            stmt = stmt.where(AuditLog.actor_user_id == actor_user_id)
        if request_id:
            stmt = stmt.where(AuditLog.request_id.contains(request_id))
        stmt = stmt.order_by(AuditLog.created_at.desc()).limit(limit)
        logs = list((await self.session.scalars(stmt)).all())
        return [AuditLogRead.model_validate(log) for log in logs]

    async def list_runs(
        self,
        *,
        since_days: int,
        agent_id: str | None = None,
        status: str | None = None,
        user_id: str | None = None,
        limit: int = 50,
    ) -> list[AdminRunRead]:
        rows = await self._run_agent_rows(
            since=self._since(since_days),
            agent_id=agent_id,
            status=status,
            user_id=user_id,
        )
        return self._build_recent_runs(rows, limit=limit)

    async def _run_agent_rows(
        self,
        *,
        since: datetime,
        agent_id: str | None = None,
        status: str | None = None,
        user_id: str | None = None,
    ) -> list[tuple[AgentRun, AgentRunAgent, AgentVersion, Agent]]:
        stmt = (
            select(AgentRun, AgentRunAgent, AgentVersion, Agent)
            .join(AgentRunAgent, AgentRunAgent.run_id == AgentRun.id)
            .join(AgentVersion, AgentVersion.id == AgentRunAgent.agent_version_id)
            .join(Agent, Agent.id == AgentVersion.agent_id)
            .where(AgentRun.created_at >= since)
            .order_by(AgentRun.created_at.desc(), AgentRunAgent.execution_order)
        )
        if agent_id:
            stmt = stmt.where(Agent.id == agent_id)
        if status:
            stmt = stmt.where(AgentRun.status == status)
        if user_id:
            stmt = stmt.where(AgentRun.user_id == user_id)
        return list((await self.session.execute(stmt)).all())

    async def _build_summary(
        self,
        rows: list[tuple[AgentRun, AgentRunAgent, AgentVersion, Agent]],
        *,
        since: datetime,
        since_days: int,
    ) -> AdminDashboardSummary:
        runs = self._distinct_runs(rows)
        audit_events = await self.session.scalar(
            select(func.count()).select_from(AuditLog).where(AuditLog.created_at >= since)
        )
        return AdminDashboardSummary(
            since_days=since_days,
            total_runs=len(runs),
            completed_runs=sum(1 for run in runs.values() if run.status == "completed"),
            failed_runs=sum(1 for run in runs.values() if run.status == "failed"),
            blocked_runs=sum(1 for run in runs.values() if run.status == "blocked"),
            running_runs=sum(1 for run in runs.values() if run.status == "running"),
            active_users=await self._count(User, User.status == "active"),
            published_agents=await self._count(Agent, Agent.status == "published"),
            active_tools=await self._count(Tool, Tool.status == "active"),
            pending_publish_requests=await self._count(PublishRequest, PublishRequest.status == "pending"),
            audit_events=int(audit_events or 0),
        )

    def _build_agent_usage(
        self, rows: list[tuple[AgentRun, AgentRunAgent, AgentVersion, Agent]]
    ) -> list[AgentUsageRead]:
        stats: dict[str, dict] = {}
        for run, _link, _version, agent in rows:
            item = stats.setdefault(
                agent.id,
                {
                    "agent": agent,
                    "total": 0,
                    "completed": 0,
                    "failed": 0,
                    "blocked": 0,
                    "latencies": [],
                    "last_run_at": None,
                },
            )
            item["total"] += 1
            if run.status == "completed":
                item["completed"] += 1
            if run.status == "failed":
                item["failed"] += 1
            if run.status == "blocked":
                item["blocked"] += 1
            latency = self._latency_ms(run)
            if latency:
                item["latencies"].append(latency)
            if item["last_run_at"] is None or run.created_at > item["last_run_at"]:
                item["last_run_at"] = run.created_at

        usage = []
        for item in stats.values():
            agent = item["agent"]
            latencies = item["latencies"]
            usage.append(
                AgentUsageRead(
                    agent_id=agent.id,
                    agent_name=agent.name,
                    visibility=agent.visibility,
                    status=agent.status,
                    total_runs=item["total"],
                    completed_runs=item["completed"],
                    failed_runs=item["failed"],
                    blocked_runs=item["blocked"],
                    avg_latency_ms=int(sum(latencies) / len(latencies)) if latencies else 0,
                    last_run_at=item["last_run_at"],
                )
            )
        return sorted(usage, key=lambda item: (-item.total_runs, item.agent_name))

    def _build_buckets(
        self,
        rows: list[tuple[AgentRun, AgentRunAgent, AgentVersion, Agent]],
        bucket: str,
    ) -> list[AgentUsageBucketRead]:
        grouped: dict[tuple[str, str], dict] = defaultdict(
            lambda: {"run_count": 0, "completed": 0, "failed": 0, "blocked": 0, "name": ""}
        )
        for run, _link, _version, agent in rows:
            key = (self._bucket_start(run.created_at, bucket), agent.id)
            grouped[key]["name"] = agent.name
            grouped[key]["run_count"] += 1
            if run.status == "completed":
                grouped[key]["completed"] += 1
            if run.status == "failed":
                grouped[key]["failed"] += 1
            if run.status == "blocked":
                grouped[key]["blocked"] += 1
        buckets = [
            AgentUsageBucketRead(
                bucket_start=key[0],
                agent_id=key[1],
                agent_name=value["name"],
                run_count=value["run_count"],
                completed_count=value["completed"],
                failed_count=value["failed"],
                blocked_count=value["blocked"],
            )
            for key, value in grouped.items()
        ]
        return sorted(buckets, key=lambda item: (item.bucket_start, item.agent_name), reverse=True)[:100]

    def _build_recent_runs(
        self,
        rows: list[tuple[AgentRun, AgentRunAgent, AgentVersion, Agent]],
        *,
        limit: int,
    ) -> list[AdminRunRead]:
        grouped: dict[str, dict] = {}
        for run, link, version, agent in rows:
            item = grouped.setdefault(run.id, {"run": run, "agents": []})
            item["agents"].append(
                AdminRunAgentRead(
                    agent_id=agent.id,
                    agent_version_id=version.id,
                    agent_name=agent.name,
                    execution_order=link.execution_order,
                    status=link.status,
                    snapshot_json=link.snapshot_json,
                )
            )
        result = []
        for item in grouped.values():
            run = item["run"]
            result.append(
                AdminRunRead(
                    id=run.id,
                    user_id=run.user_id,
                    status=run.status,
                    input_preview=run.input_message[:160],
                    execution_mode=run.execution_mode,
                    created_at=run.created_at,
                    started_at=run.started_at,
                    completed_at=run.completed_at,
                    latency_ms=self._latency_ms(run),
                    agents=sorted(item["agents"], key=lambda agent: agent.execution_order),
                )
            )
        return sorted(result, key=lambda item: item.created_at, reverse=True)[:limit]

    async def _count(self, model, *where_clauses) -> int:
        stmt = select(func.count()).select_from(model)
        for clause in where_clauses:
            stmt = stmt.where(clause)
        return int(await self.session.scalar(stmt) or 0)

    @staticmethod
    def _distinct_runs(rows: list[tuple[AgentRun, AgentRunAgent, AgentVersion, Agent]]) -> dict[str, AgentRun]:
        return {run.id: run for run, _link, _version, _agent in rows}

    @staticmethod
    def _since(days: int) -> datetime:
        return datetime.now(UTC) - timedelta(days=days)

    @staticmethod
    def _bucket_start(value: datetime, bucket: str) -> str:
        if bucket == "hour":
            return value.strftime("%Y-%m-%d %H:00")
        return value.strftime("%Y-%m-%d")

    @staticmethod
    def _latency_ms(run: AgentRun) -> int:
        if not run.started_at or not run.completed_at:
            return 0
        return max(0, int((run.completed_at - run.started_at).total_seconds() * 1000))
