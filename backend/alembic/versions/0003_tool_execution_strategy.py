from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "0003_tool_execution_strategy"
down_revision = "0002_tools_metadata"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {column["name"] for column in inspector.get_columns("tools")}

    if "execution_strategy" not in columns:
        op.add_column(
            "tools",
            sa.Column(
                "execution_strategy",
                sa.String(length=32),
                nullable=False,
                server_default="sandbox",
            ),
        )
        op.execute(
            "UPDATE tools SET execution_strategy = 'host_context' "
            "WHERE tool_type IN ('rag', 'grep')"
        )
        with op.batch_alter_table("tools") as batch:
            batch.alter_column("execution_strategy", server_default=None)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {column["name"] for column in inspector.get_columns("tools")}

    if "execution_strategy" in columns:
        op.drop_column("tools", "execution_strategy")
