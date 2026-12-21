"""Structured ticket filters and one public view per signed-in account."""

import sqlalchemy as sa

from alembic import op

revision = "0009_board_sorting"
down_revision = "0008_request_board"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("development_requests", sa.Column("category", sa.String(24), nullable=False, server_default="other"))
    op.add_column("development_requests", sa.Column("priority", sa.String(16), nullable=False, server_default="normal"))
    op.execute("UPDATE development_requests SET category = 'question' WHERE recipient_id IS NOT NULL")
    op.add_column("board_reactions", sa.Column("viewed", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column("board_reactions", "viewed")
    op.drop_column("development_requests", "priority")
    op.drop_column("development_requests", "category")
