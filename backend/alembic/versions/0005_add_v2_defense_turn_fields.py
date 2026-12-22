"""add_v2_defense_turn_fields

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-22
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005"
down_revision: Union[str, Sequence[str], None] = "0004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _v2_turn_column_defs() -> tuple[tuple[str, sa.Column], ...]:
    return (
        ("idempotency_key", sa.Column("idempotency_key", sa.String(length=120), nullable=True)),
        ("ai_fallback_used", sa.Column("ai_fallback_used", sa.Boolean(), nullable=False, server_default=sa.false())),
        ("evaluation_model_used", sa.Column("evaluation_model_used", sa.String(length=80), nullable=False, server_default="")),
    )


def upgrade() -> None:
    """Agrega campos de idempotencia y trazabilidad IA en defense_turns (SQLite y PostgreSQL)."""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_cols = {c["name"] for c in inspector.get_columns("defense_turns")}
    missing_cols = [col for name, col in _v2_turn_column_defs() if name not in existing_cols]

    if missing_cols:
        with op.batch_alter_table("defense_turns") as batch_op:
            for col in missing_cols:
                batch_op.add_column(col)

    existing_indexes = {idx["name"] for idx in sa.inspect(bind).get_indexes("defense_turns")}
    if "uq_defense_turns_session_turn_number" not in existing_indexes:
        op.create_index(
            "uq_defense_turns_session_turn_number",
            "defense_turns",
            ["session_id", "turn_number"],
            unique=True,
        )
    if "uq_defense_turns_session_idempotency" not in existing_indexes:
        op.create_index(
            "uq_defense_turns_session_idempotency",
            "defense_turns",
            ["session_id", "idempotency_key"],
            unique=True,
            sqlite_where=sa.text("idempotency_key IS NOT NULL"),
            postgresql_where=sa.text("idempotency_key IS NOT NULL"),
        )


def downgrade() -> None:
    """Revierte columnas e índices V2 de defense_turns."""
    bind = op.get_bind()
    existing_indexes = {idx["name"] for idx in sa.inspect(bind).get_indexes("defense_turns")}
    for idx_name in ("uq_defense_turns_session_idempotency", "uq_defense_turns_session_turn_number"):
        if idx_name in existing_indexes:
            op.drop_index(idx_name, table_name="defense_turns")

    existing_cols = {c["name"] for c in sa.inspect(bind).get_columns("defense_turns")}
    to_drop = [name for name, _ in reversed(_v2_turn_column_defs()) if name in existing_cols]
    if to_drop:
        with op.batch_alter_table("defense_turns") as batch_op:
            for name in to_drop:
                batch_op.drop_column(name)
