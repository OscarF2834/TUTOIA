"""add_v2_defense_session_fields

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-21
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

from app.infrastructure.db.schema_migrations import deduplicate_legacy_active_v2_sessions

revision: str = "0004"
down_revision: Union[str, Sequence[str], None] = "0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

def _v2_column_defs() -> tuple[tuple[str, sa.Column], ...]:
    return (
        ("experience_version", sa.Column("experience_version", sa.String(length=10), nullable=False, server_default="v1")),
        ("max_follow_ups_per_question", sa.Column("max_follow_ups_per_question", sa.Integer(), nullable=False, server_default="1")),
        ("idempotency_key", sa.Column("idempotency_key", sa.String(length=120), nullable=True)),
        ("ai_fallback_used", sa.Column("ai_fallback_used", sa.Boolean(), nullable=False, server_default=sa.false())),
        ("planning_model_used", sa.Column("planning_model_used", sa.String(length=80), nullable=False, server_default="")),
    )


def upgrade() -> None:
    """Agrega columnas e índices V2 siendo compatible con bases pre-creadas y duplicados 5.1."""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_cols = {c["name"] for c in inspector.get_columns("defense_sessions")}
    missing_cols = [col for name, col in _v2_column_defs() if name not in existing_cols]

    if missing_cols:
        with op.batch_alter_table("defense_sessions") as batch_op:
            for col in missing_cols:
                batch_op.add_column(col)

    # Resolver duplicados activos V2 heredados de 5.1 sin borrar registros antes del índice único.
    deduplicate_legacy_active_v2_sessions(bind)

    existing_indexes = {idx["name"] for idx in sa.inspect(bind).get_indexes("defense_sessions")}
    if "ix_defense_sessions_experience_version" not in existing_indexes:
        op.create_index(
            "ix_defense_sessions_experience_version",
            "defense_sessions",
            ["experience_version"],
        )
    if "uq_defense_sessions_idempotency_key" not in existing_indexes:
        op.create_index(
            "uq_defense_sessions_idempotency_key",
            "defense_sessions",
            ["idempotency_key"],
            unique=True,
        )
    if "uq_defense_sessions_active_v2_doc" not in existing_indexes:
        op.create_index(
            "uq_defense_sessions_active_v2_doc",
            "defense_sessions",
            ["fdc_document_id"],
            unique=True,
            sqlite_where=sa.text("experience_version = 'v2' AND state != 'COMPLETED'"),
            postgresql_where=sa.text("experience_version = 'v2' AND state != 'COMPLETED'"),
        )


def downgrade() -> None:
    """Revierte columnas e índices V2 de forma segura en SQLite y PostgreSQL."""
    bind = op.get_bind()
    existing_indexes = {idx["name"] for idx in sa.inspect(bind).get_indexes("defense_sessions")}
    for idx_name in (
        "uq_defense_sessions_active_v2_doc",
        "uq_defense_sessions_idempotency_key",
        "ix_defense_sessions_experience_version",
    ):
        if idx_name in existing_indexes:
            op.drop_index(idx_name, table_name="defense_sessions")

    existing_cols = {c["name"] for c in sa.inspect(bind).get_columns("defense_sessions")}
    to_drop = [name for name, _ in reversed(_v2_column_defs()) if name in existing_cols]
    if to_drop:
        with op.batch_alter_table("defense_sessions") as batch_op:
            for name in to_drop:
                batch_op.drop_column(name)
