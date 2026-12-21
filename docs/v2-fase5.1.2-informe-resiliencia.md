# TutoIA V2 — Informe de Resiliencia Fase 5.1.2

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `9904232`
- **Estado:** Implementado y verificado localmente (sin commit, sin push ni Fase 5.2).

## 1. Hallazgos corregidos

1. **Recuperación atómica de reservas `PREPARING` abandonadas y `GET` seguro:**
   - [settings.py](file:///c:/laragon/www/TUTOIA/backend/app/core/settings.py) incorpora `V2_SESSION_PREPARING_TTL_SECONDS` (por defecto `60.0s`, configurable entre `0.05s` y `600s`), inyectado vía [container.py](file:///c:/laragon/www/TUTOIA/backend/app/core/container.py) y [v2_container_wiring.py](file:///c:/laragon/www/TUTOIA/backend/app/core/v2_container_wiring.py).
   - [sqlalchemy_defense_repository.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/repositories/sqlalchemy_defense_repository.py) implementa `delete_stale_preparing_session(session_id, stale_before)` mediante `DELETE` condicional atómico (`experience_version = 'v2'`, `state = 'PREPARING'`, `created_at <= stale_before`), protegiendo cualquier planificación activa o recién transicionada a `AURA_SPEAKING`.
   - [create_v2_defense_session.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/create_v2_defense_session.py) (242 líneas) reclama atómicamente reservas expiradas tanto al iniciar como durante la espera concurrente, manteniendo una sola planificación efectiva.
   - [aura_v2_session_dtos.py](file:///c:/laragon/www/TUTOIA/backend/app/application/dto/aura_v2_session_dtos.py) y [aura_v2_session_http_schemas.py](file:///c:/laragon/www/TUTOIA/backend/app/presentation/api/v2/schemas/aura_v2_session_http_schemas.py) permiten `active_question: None` cuando `state == "PREPARING"` y aún no existen preguntas listas, por lo que `GET /api/v2/aura/sessions/{session_id}` responde controladamente `200 OK` (nunca `500`).

2. **Migración Alembic `0004` idempotente y resolución de duplicados heredados de 5.1:**
   - [schema_migrations.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/schema_migrations.py) agrega `deduplicate_legacy_active_v2_sessions(conn)` (compatible con SQLite y PostgreSQL): conserva activa la sesión V2 más reciente por documento (priorizando sesiones listas sobre `PREPARING`) y marca las duplicadas anteriores como `COMPLETED` con `completed_at`, **sin borrar filas ni perder información**.
   - [0004_add_v2_defense_session_fields.py](file:///c:/laragon/www/TUTOIA/backend/alembic/versions/0004_add_v2_defense_session_fields.py) inspecciona columnas e índices existentes antes de crear o revertir, evitando fallos en bases donde `DB_AUTO_CREATE=True` ya creó parte del esquema 5.1, y ejecuta la deduplicación antes de crear `uq_defense_sessions_active_v2_doc`.

## 2. Verificación

- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **154 passed (100%)** (0 fallos, sin Gemini real).
- Nuevas regresiones en [test_aura_v2_sessions_resilience.py](file:///c:/laragon/www/TUTOIA/backend/tests/integration/test_aura_v2_sessions_resilience.py):
  - Recuperación atómica de reserva `PREPARING` abandonada tras reinicio bajo 4 hilos concurrentes (1 sola planificación, nueva sesión en `AURA_SPEAKING`).
  - Protección de planificación activa dentro del TTL + `GET` durante `PREPARING` (`200 OK`, `state="PREPARING"`, `active_question=None`, nunca `500`).
  - Migración Alembic `0004` + `ensure_defense_session_v2_columns` sobre BD heredada de 5.1 con columnas/índices preexistentes y 2 sesiones V2 activas duplicadas (ambas preservadas, solo la más reciente queda activa).

## 3. Estado

- Rama `feat/tutoia-v2`, sin commit ni push. Sin cambios en frontend, sin nuevas dependencias ni Fase 5.2.
