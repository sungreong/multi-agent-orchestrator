from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "0002_tools_metadata"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    columns = {column["name"] for column in inspector.get_columns("tools")}

    if "group_name" not in columns:
        op.add_column(
            "tools",
            sa.Column("group_name", sa.String(length=120), nullable=False, server_default="기본"),
        )
        op.alter_column("tools", "group_name", server_default=None)

    if "package_names" not in columns:
        op.add_column(
            "tools",
            sa.Column("package_names", sa.JSON(), nullable=False, server_default=sa.text("'[]'::json")),
        )
        op.alter_column("tools", "package_names", server_default=None)

    if "test_cases_json" not in columns:
        op.add_column(
            "tools",
            sa.Column("test_cases_json", sa.JSON(), nullable=False, server_default=sa.text("'[]'::json")),
        )
        op.alter_column("tools", "test_cases_json", server_default=None)

    indexes = {index["name"] for index in inspector.get_indexes("tools")}
    if "ix_tools_group_name" not in indexes:
        op.create_index("ix_tools_group_name", "tools", ["group_name"])


def downgrade() -> None:
    # Current 0001_initial already defines these columns, so downgrading this
    # compatibility migration should preserve the 0001 schema contract.
    pass
