"""Migración incremental idempotente de columnas e índices V2 sobre defense_sessions."""
from sqlalchemy import Engine, inspect, text


def ensure_defense_session_v2_columns(engine: Engine) -> None:
    """Agrega columnas e índices V2 en bases preexistentes cuando DB_AUTO_CREATE=True."""
    inspector = inspect(engine)
    if "defense_sessions" not in inspector.get_table_names():
        return

    existing_columns = {col["name"] for col in inspector.get_columns("defense_sessions")}
    statements: list[str] = []

    if "experience_version" not in existing_columns:
        statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN experience_version VARCHAR(10) NOT NULL DEFAULT 'v1'"
        )
    if "max_follow_ups_per_question" not in existing_columns:
        statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN max_follow_ups_per_question INTEGER NOT NULL DEFAULT 1"
        )
    if "idempotency_key" not in existing_columns:
        statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN idempotency_key VARCHAR(120)"
        )
    if "ai_fallback_used" not in existing_columns:
        statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN ai_fallback_used BOOLEAN NOT NULL DEFAULT 0"
        )
    if "planning_model_used" not in existing_columns:
        statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN planning_model_used VARCHAR(80) NOT NULL DEFAULT ''"
        )

    statements.append(
        "CREATE INDEX IF NOT EXISTS ix_defense_sessions_experience_version "
        "ON defense_sessions (experience_version)"
    )
    statements.append(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_defense_sessions_idempotency_key "
        "ON defense_sessions (idempotency_key)"
    )
    statements.append(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_defense_sessions_active_v2_doc "
        "ON defense_sessions (fdc_document_id) "
        "WHERE experience_version = 'v2' AND state != 'COMPLETED'"
    )

    with engine.begin() as conn:
        for stmt in statements:
            conn.execute(text(stmt))
