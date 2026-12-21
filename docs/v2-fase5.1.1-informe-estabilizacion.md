# TutoIA V2 — Informe de Estabilización Fase 5.1.1

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `750f2c5`
- **Estado:** Implementado y verificado localmente (sin commit, sin push y sin Fase 5.2).

## 1. Hallazgos de auditoría corregidos

1. **Idempotencia atómica previa a planificación y liberación de reservas fallidas:**
   - [defense_session_model.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/models/defense_session_model.py) y la migración Alembic `0004` añaden el índice único parcial `uq_defense_sessions_active_v2_doc` sobre `(fdc_document_id)` cuando `experience_version = 'v2' AND state != 'COMPLETED'`, además de `uq_defense_sessions_idempotency_key`.
   - [create_v2_defense_session.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/create_v2_defense_session.py) (247 líneas) reserva atómicamente una fila `PREPARING` en BD **antes** de invocar el planificador IA. Las solicitudes concurrentes esperan al ganador y reutilizan la sesión lista (`idempotent_reused=True`, 1 sola planificación). Si la misma `Idempotency-Key` se usa con otro documento o versión responde `409 Conflict`. Si la planificación falla, se elimina la reserva `PREPARING` (`delete_session`) para no bloquear reintentos posteriores.
2. **Aislamiento bidireccional V1 ↔ V2:**
   - Todos los casos de uso V1 ([get_defense_session.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/get_defense_session.py), [submit_defense_turn.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/submit_defense_turn.py), [synthesize_aura_speech.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/synthesize_aura_speech.py), [export_defense_acta.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/export_defense_acta.py), [list_defense_history.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/list_defense_history.py), [record_human_evaluation.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/record_human_evaluation.py)) rechazan sesiones V2 con `404`.
   - [sqlalchemy_validation_repository.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/repositories/sqlalchemy_validation_repository.py) filtra `experience_version == "v1"` en `list_defense_history`. V1 permanece intacto con sus 4 preguntas.
3. **Eliminación de instrucciones heredadas de 4 preguntas y validación estricta del plan V2:**
   - [aura_v2_defense_policy.py](file:///c:/laragon/www/TUTOIA/backend/app/domain/strategies/aura_v2_defense_policy.py) añade `build_v2_jury_guidance` (0 referencias a "4 preguntas") consumido por [v2_defense_planner_adapter.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/adapters/v2_defense_planner_adapter.py).
   - [gemini_v2_defense_schemas.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/adapters/gemini_v2_defense_schemas.py) valida mediante `@model_validator` que los índices sean exactamente `[0, 1, 2]` y los ejes únicos sean `("PROBLEMA_Y_FUNDAMENTACION", "METODOLOGIA_Y_DESARROLLO", "RESULTADOS_Y_VALIDACION")` en orden; cualquier plan inválido dispara `FallbackV2SessionPlannerAdapter` hacia el respaldo heurístico V2.
4. **Persistencia de `ai_fallback_used` y `planning_model_used`:**
   - Persistidos en `defense_sessions` ([defense_session.py](file:///c:/laragon/www/TUTOIA/backend/app/domain/entities/defense_session.py), [sqlalchemy_defense_repository.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/repositories/sqlalchemy_defense_repository.py)) y proyectados por defecto en [aura_v2_session_dtos.py](file:///c:/laragon/www/TUTOIA/backend/app/application/dto/aura_v2_session_dtos.py) para `POST` (`201`), reintentos idempotentes (`200`) y `GET`.
5. **Migración Alembic `0004` reversible y compatible con `DB_AUTO_CREATE=False`:**
   - [0004_add_v2_defense_session_fields.py](file:///c:/laragon/www/TUTOIA/backend/alembic/versions/0004_add_v2_defense_session_fields.py) (`down_revision = "0003"`) agrega las 5 columnas y 3 índices (compatible con SQLite y PostgreSQL) y los revierte completamente en `downgrade()`. [schema_migrations.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/schema_migrations.py) se mantiene sincronizado para entornos `DB_AUTO_CREATE=True`.

## 2. Resultados de pruebas

- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **151 passed (100%)** (0 fallos, sin Gemini real).
- Nuevas regresiones en [test_aura_v2_defense_planner.py](file:///c:/laragon/www/TUTOIA/backend/tests/unit/test_aura_v2_defense_planner.py) y [test_aura_v2_sessions_stabilization.py](file:///c:/laragon/www/TUTOIA/backend/tests/integration/test_aura_v2_sessions_stabilization.py):
  - Concurrencia real con 5 hilos simultáneos → 1 sola planificación, 1 sesión creada (`1×201`, `4×200`).
  - Fallo de planificación → liberación inmediata de reserva `PREPARING` y éxito en reintento con misma clave.
  - Persistencia verificada de `ai_fallback_used` y `planning_model_used` en `POST` (201), reintento (200) y `GET` (200).
  - Bloqueo `404` de todos los endpoints V1 (GET, turn text, TTS, acta, evaluaciones) y exclusión del historial V1 sobre sesiones V2.
  - Ausencia de `"4 preguntas"` en el prompt V2 y fallback automático ante índices desordenados o ejes duplicados.
  - Migración real `alembic upgrade 0003` → datos V1 → `upgrade head (0004)` → `POST /api/v2/aura/sessions` con `DB_AUTO_CREATE=False` → `downgrade 0003`.

## 3. Estado y restricciones

- Rama `feat/tutoia-v2`, sin commit ni push. Sin cambios en frontend, sin nuevas dependencias y sin llamadas reales a Gemini.
