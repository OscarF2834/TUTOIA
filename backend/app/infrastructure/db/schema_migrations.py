"""Migración incremental idempotente de columnas V2 sobre defense_sessions."""
from sqlalchemy import Engine, inspect, text


def ensure_defense_session_v2_columns(engine: Engine) -> None:
    """Agrega columnas de aislamiento e idempotencia V2 en bases preexistentes."""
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

    statements.append(
        "CREATE INDEX IF NOT EXISTS ix_defense_sessions_experience_version "
        "ON defense_sessions (experience_version)"
    )
    statements.append(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_defense_sessions_idempotency_key "
        "ON defense_sessions (idempotency_key)"
    )

    with engine.begin() as conn:
        for stmt in statements:
            conn.execute(text(stmt))
