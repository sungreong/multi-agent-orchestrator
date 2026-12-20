"""Opt-in public summaries, development progress and board activity."""

import sqlalchemy as sa
from alembic import op

revision = "0008_request_board"
down_revision = "0007_development_requests"
branch_labels = None
depends_on = None


def upgrade():
    table = "development_requests"
    op.add_column(table, sa.Column("recipient_id", sa.String(36)))
    op.add_column(table, sa.Column("public_summary", sa.Text()))
    op.add_column(table, sa.Column("due_date", sa.Date()))
    op.add_column(table, sa.Column("progress", sa.Integer()))
    op.add_column(table, sa.Column("release", sa.String(300)))
    op.add_column(table, sa.Column("status_revision", sa.Integer(), nullable=False, server_default="1"))
    op.create_table(
        "board_reactions",
        sa.Column("ticket_id", sa.String(36), sa.ForeignKey(table + ".id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.String(36), primary_key=True),
        sa.Column("liked", sa.Boolean(), nullable=False),
        sa.Column("watching", sa.Boolean(), nullable=False),
        sa.Column("seen_revision", sa.Integer(), nullable=False),
    )
    op.create_table(
        "board_comments",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("ticket_id", sa.String(36), sa.ForeignKey(table + ".id", ondelete="CASCADE"), index=True, nullable=False),
        sa.Column("author", sa.String(255), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    op.drop_table("board_comments")
    op.drop_table("board_reactions")
    for column in ("recipient_id", "status_revision", "release", "progress", "due_date", "public_summary"):
        op.drop_column("development_requests", column)
