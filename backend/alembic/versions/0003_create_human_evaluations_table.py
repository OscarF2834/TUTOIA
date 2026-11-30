"""create_human_evaluations_table

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-30
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0003"
down_revision: Union[str, Sequence[str], None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSON_VARIANT = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    """Crea tabla human_jury_evaluations del Módulo 3B."""
    op.create_table(
        "human_jury_evaluations",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey("defense_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("evaluator_name", sa.String(length=150), nullable=False),
        sa.Column("evaluator_role", sa.String(length=40), nullable=False),
        sa.Column("criteria_scores", JSON_VARIANT, nullable=False),
        sa.Column("weighted_score", sa.Float(), nullable=False),
        sa.Column("human_verdict", sa.String(length=40), nullable=False),
        sa.Column("observations", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_human_jury_evaluations_session_id",
        "human_jury_evaluations",
        ["session_id"],
    )


def downgrade() -> None:
    """Revierte la tabla human_jury_evaluations del Módulo 3B."""
    op.drop_index("ix_human_jury_evaluations_session_id", table_name="human_jury_evaluations")
    op.drop_table("human_jury_evaluations")
