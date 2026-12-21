from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel

from app.schemas.common import OrmModel, PublicMetadata


class AuditLogRead(OrmModel):
    id: str
    actor_user_id: str | None
    action: str
    entity_type: str
    entity_id: str
    request_id: str
    metadata_json: PublicMetadata
    created_at: datetime


class AdminDashboardSummary(BaseModel):
    since_days: int
    total_runs: int
    completed_runs: int
    failed_runs: int
    blocked_runs: int
    running_runs: int
    active_users: int
    published_agents: int
    active_tools: int
    pending_publish_requests: int
    audit_events: int


class AgentUsageRead(BaseModel):
    agent_id: str
    agent_name: str
    visibility: str
    status: str
    total_runs: int
    completed_runs: int
    failed_runs: int
    blocked_runs: int
    avg_latency_ms: int
    last_run_at: datetime | None


class AgentUsageBucketRead(BaseModel):
    bucket_start: str
    agent_id: str
    agent_name: str
    run_count: int
    completed_count: int
    failed_count: int
    blocked_count: int


class AdminRunAgentRead(BaseModel):
    agent_id: str
    agent_version_id: str
    agent_name: str
    execution_order: int
    status: str
    snapshot_json: PublicMetadata


class AdminRunRead(BaseModel):
    id: str
    user_id: str
    status: str
    input_preview: str
    execution_mode: str
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
    latency_ms: int
    agents: list[AdminRunAgentRead]


class AdminDashboardRead(BaseModel):
    summary: AdminDashboardSummary
    agent_usage: list[AgentUsageRead]
    buckets: list[AgentUsageBucketRead]
    recent_runs: list[AdminRunRead]
    audit_logs: list[AuditLogRead]
