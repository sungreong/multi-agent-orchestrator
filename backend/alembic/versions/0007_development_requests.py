"""Keep development tickets and their activity after a draft is replaced."""

import sqlalchemy as sa

from alembic import op

revision = "0007_development_requests"
down_revision = "0006_document_metadata"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "development_requests",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("requester_id", sa.String(36), nullable=False, index=True),
        sa.Column("requester", sa.String(255), nullable=False),
        sa.Column("version_id", sa.String(36), nullable=False),
        sa.Column("agent_name", sa.String(255), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, index=True),
        sa.Column("assignee_id", sa.String(36)),
        sa.Column("assignee", sa.String(255)),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("events", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    op.drop_table("development_requests")
