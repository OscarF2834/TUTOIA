"""Migración incremental idempotente y deduplicación segura de sesiones V2."""
from collections import defaultdict
from datetime import datetime, timezone

from sqlalchemy import Connection, Engine, inspect, text


def deduplicate_legacy_active_v2_sessions(conn: Connection) -> int:
    """Resuelve sesiones V2 activas duplicadas heredadas de 5.1 sin borrar registros.

    Conserva activa la sesión más reciente (priorizando estados listos sobre PREPARING)
    y marca las anteriores como COMPLETED preservando preguntas, turnos y metadatos.
    Compatible con SQLite y PostgreSQL.
    """
    rows = conn.execute(
        text(
            "SELECT id, fdc_document_id, state, created_at "
            "FROM defense_sessions "
            "WHERE experience_version = 'v2' AND state != 'COMPLETED'"
        )
    ).mappings().all()

    by_doc: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        by_doc[str(row["fdc_document_id"])].append(dict(row))

    now_utc = datetime.now(timezone.utc)
    resolved_count = 0
    for group in by_doc.values():
        if len(group) <= 1:
            continue
        group.sort(
            key=lambda item: (
                0 if item["state"] == "PREPARING" else 1,
                str(item["created_at"]),
                str(item["id"]),
            ),
            reverse=True,
        )
        for older in group[1:]:
            conn.execute(
                text(
                    "UPDATE defense_sessions "
                    "SET state = 'COMPLETED', completed_at = COALESCE(completed_at, :completed_at) "
                    "WHERE id = :session_id"
                ),
                {"completed_at": now_utc, "session_id": older["id"]},
            )
            resolved_count += 1
    return resolved_count


def ensure_defense_session_v2_columns(engine: Engine) -> None:
    """Agrega columnas e índices V2 en bases preexistentes cuando DB_AUTO_CREATE=True."""
    inspector = inspect(engine)
    if "defense_sessions" not in inspector.get_table_names():
        return

    existing_columns = {col["name"] for col in inspector.get_columns("defense_sessions")}
    dialect = engine.dialect.name
    bool_default = "FALSE" if dialect == "postgresql" else "0"

    column_statements: list[str] = []
    if "experience_version" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN experience_version VARCHAR(10) NOT NULL DEFAULT 'v1'"
        )
    if "max_follow_ups_per_question" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN max_follow_ups_per_question INTEGER NOT NULL DEFAULT 1"
        )
    if "idempotency_key" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN idempotency_key VARCHAR(120)"
        )
    if "ai_fallback_used" not in existing_columns:
        column_statements.append(
            f"ALTER TABLE defense_sessions ADD COLUMN ai_fallback_used BOOLEAN NOT NULL DEFAULT {bool_default}"
        )
    if "planning_model_used" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN planning_model_used VARCHAR(80) NOT NULL DEFAULT ''"
        )
    if "evaluating_lock_token" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN evaluating_lock_token VARCHAR(64)"
        )
    if "evaluating_lock_heartbeat_at" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN evaluating_lock_heartbeat_at TIMESTAMP"
        )
    if "evaluating_previous_state" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_sessions ADD COLUMN evaluating_previous_state VARCHAR(30)"
        )

    index_statements = [
        "CREATE INDEX IF NOT EXISTS ix_defense_sessions_experience_version "
        "ON defense_sessions (experience_version)",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_defense_sessions_idempotency_key "
        "ON defense_sessions (idempotency_key)",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_defense_sessions_active_v2_doc "
        "ON defense_sessions (fdc_document_id) "
        "WHERE experience_version = 'v2' AND state != 'COMPLETED'",
    ]

    with engine.begin() as conn:
        for stmt in column_statements:
            conn.execute(text(stmt))
        deduplicate_legacy_active_v2_sessions(conn)
        for stmt in index_statements:
            conn.execute(text(stmt))
    ensure_defense_turn_v2_columns(engine)


def ensure_defense_turn_v2_columns(engine: Engine) -> None:
    """Agrega columnas e índices de idempotencia V2 sobre defense_turns."""
    inspector = inspect(engine)
    if "defense_turns" not in inspector.get_table_names():
        return

    existing_columns = {col["name"] for col in inspector.get_columns("defense_turns")}
    bool_default = "FALSE" if engine.dialect.name == "postgresql" else "0"
    column_statements: list[str] = []
    if "idempotency_key" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_turns ADD COLUMN idempotency_key VARCHAR(120)"
        )
    if "ai_fallback_used" not in existing_columns:
        column_statements.append(
            f"ALTER TABLE defense_turns ADD COLUMN ai_fallback_used BOOLEAN NOT NULL DEFAULT {bool_default}"
        )
    if "evaluation_model_used" not in existing_columns:
        column_statements.append(
            "ALTER TABLE defense_turns ADD COLUMN evaluation_model_used VARCHAR(80) NOT NULL DEFAULT ''"
        )

    main_q_predicate = "is_follow_up IS FALSE" if engine.dialect.name == "postgresql" else "is_follow_up = 0"
    index_statements = [
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_defense_turns_session_turn_number "
        "ON defense_turns (session_id, turn_number)",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_defense_turns_session_idempotency "
        "ON defense_turns (session_id, idempotency_key) WHERE idempotency_key IS NOT NULL",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_defense_turns_session_main_question "
        f"ON defense_turns (session_id, question_index) WHERE {main_q_predicate}",
    ]
    with engine.begin() as conn:
        for stmt in column_statements:
            conn.execute(text(stmt))
        for stmt in index_statements:
            conn.execute(text(stmt))
