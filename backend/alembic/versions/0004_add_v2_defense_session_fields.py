"""add_v2_defense_session_fields

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-21
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0004"
down_revision: Union[str, Sequence[str], None] = "0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Agrega metadatos de aislamiento, idempotencia y trazabilidad V2 a defense_sessions."""
    with op.batch_alter_table("defense_sessions") as batch_op:
        batch_op.add_column(
            sa.Column("experience_version", sa.String(length=10), nullable=False, server_default="v1")
        )
        batch_op.add_column(
            sa.Column("max_follow_ups_per_question", sa.Integer(), nullable=False, server_default="1")
        )
        batch_op.add_column(
            sa.Column("idempotency_key", sa.String(length=120), nullable=True)
        )
        batch_op.add_column(
            sa.Column("ai_fallback_used", sa.Boolean(), nullable=False, server_default=sa.false())
        )
        batch_op.add_column(
            sa.Column("planning_model_used", sa.String(length=80), nullable=False, server_default="")
        )

    op.create_index(
        "ix_defense_sessions_experience_version",
        "defense_sessions",
        ["experience_version"],
    )
    op.create_index(
        "uq_defense_sessions_idempotency_key",
        "defense_sessions",
        ["idempotency_key"],
        unique=True,
    )
    op.create_index(
        "uq_defense_sessions_active_v2_doc",
        "defense_sessions",
        ["fdc_document_id"],
        unique=True,
        sqlite_where=sa.text("experience_version = 'v2' AND state != 'COMPLETED'"),
        postgresql_where=sa.text("experience_version = 'v2' AND state != 'COMPLETED'"),
    )


def downgrade() -> None:
    """Revierte las columnas e índices exclusivos de TutoIA V2 en defense_sessions."""
    op.drop_index("uq_defense_sessions_active_v2_doc", table_name="defense_sessions")
    op.drop_index("uq_defense_sessions_idempotency_key", table_name="defense_sessions")
    op.drop_index("ix_defense_sessions_experience_version", table_name="defense_sessions")

    with op.batch_alter_table("defense_sessions") as batch_op:
        batch_op.drop_column("planning_model_used")
        batch_op.drop_column("ai_fallback_used")
        batch_op.drop_column("idempotency_key")
        batch_op.drop_column("max_follow_ups_per_question")
        batch_op.drop_column("experience_version")
