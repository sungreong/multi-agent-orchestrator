"""Labels and document dates for live assets and immutable revisions."""

import sqlalchemy as sa

from alembic import op

revision = "0006_document_metadata"
down_revision = "0005_document_revisions"
branch_labels = None
depends_on = None


def upgrade():
    for table in ("prompt_assets", "document_revisions"):
        op.add_column(
            table, sa.Column("document_meta", sa.JSON(), nullable=False, server_default="{}")
        )


def downgrade():
    for table in ("document_revisions", "prompt_assets"):
        op.drop_column(table, "document_meta")
