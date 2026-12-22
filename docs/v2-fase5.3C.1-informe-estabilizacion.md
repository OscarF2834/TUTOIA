# TutoIA V2 · Fase 5.3C.1 · Estabilización del backend de turnos

Base de referencia en `feat/tutoia-v2` sobre el commit `0a957f4` (sin crear ramas, sin commit ni push). Corrige exclusivamente los 3 hallazgos de auditoría sobre Fase 5.3C, reutilizando el patrón de reserva, heartbeat y verificación de propiedad de la Fase 5.1.3. Sin cambios en el frontend, nuevas dependencias ni llamadas reales a Gemini.

## 1. Hallazgos corregidos

1. **Reserva de evaluación con TTL, heartbeat y token de propiedad (`EVALUATING_TURN`):**
   - Se añadieron `V2_TURN_EVALUATION_TTL_SECONDS` (default `45.0s`) y las columnas nullable `evaluating_lock_token`, `evaluating_lock_heartbeat_at` y `evaluating_previous_state` en `defense_sessions` (ORM, `schema_migrations.py` y migración reversible Alembic `0005`).
   - `claim_v2_turn_evaluation` registra un token único y timestamp UTC en la reserva.
   - `start_turn_heartbeat` / `stop_turn_heartbeat` (`v2_turn_lock_heartbeat.py`) renuevan periódicamente el heartbeat en una sesión DB corta e independiente mientras dura la evaluación (`interval = min(10.0, max(0.01, ttl_seconds / 3.0))`), evitando que otro worker reclame una evaluación activa que supera el TTL.
   - `release_stale_v2_turn_claim` recupera atómicamente sesiones abandonadas en `EVALUATING_TURN` (heartbeat caducado o `NULL`) restaurando `evaluating_previous_state`.
   - `finalize_v2_turn_evaluation` ejecuta primero el `UPDATE` condicional verificando `state = 'EVALUATING_TURN' AND evaluating_lock_token = :lock_token`, y **solo si actualizó 1 fila** inserta el `DefenseTurnModel`. Una evaluación caducada no puede persistir resultados tardíos.
   - `release_v2_turn_claim` verifica igualmente `evaluating_lock_token`, impidiendo liberar o sobrescribir la reserva de otro worker activo.

2. **Bloqueo de calificaciones heurísticas en V2 (V1 intacto):**
   - Se agregó `build_v2_dialog_adapter` en `v2_session_wiring.py` (re-exportado en `v2_container_wiring.py`), que instancia `GeminiDefenseDialogAdapter` puro sin `FallbackDefenseDialogAdapter` ni `HeuristicDefenseDialogAdapter`.
   - `Container` incorpora `self.v2_dialog_adapter` (y parámetro opcional `v2_dialog_adapter`), preservando intacto `self.dialog_adapter` con respaldo heurístico para V1.
   - Como defensa en profundidad, `build_and_apply_v2_turn_decision` rechaza cualquier `model_used` vacío o con prefijo `heuristic` lanzando `AiProviderUnavailableError` (`HTTP 502`), restaura el estado previo, no persiste turnos y fija `ai_fallback_used=False`.

3. **Identidad atómica de pregunta/contrapregunta e idempotencia consistente:**
   - `claim_v2_turn_evaluation` valida atómicamente antes del `UPDATE` que `0 <= expected_question_index < len(planned_questions)` y que `expected_is_follow_up` coincida con `pending_follow_up_text`, ausencia de turno principal previo (`is_follow_up = False`) y conteo de contrapreguntas `< max_follow_ups_per_question`.
   - `defense_turns` añade el índice único parcial `uq_defense_turns_session_main_question (session_id, question_index) WHERE is_follow_up = 0` (SQLite) / `IS FALSE` (PostgreSQL).
   - `assert_locked_prompt_matches_command` revalida la identidad del turno bajo la reserva adquirida.
   - `aura_v2_session_router.py` rechaza con `HTTP 409` si la cabecera `Idempotency-Key` y `body.idempotency_key` difieren.
   - `_resolve_idempotent_turn` exige además coincidencia de `input_mode` (`HTTP 409` en conflicto).
   - `resolve_turn_decision` y `build_v2_turn_submission_view` reconstruyen el snapshot histórico exacto (`decision`, `state`, `current_question_index`, `active_question`, `follow_ups_used_on_question`, `overall_score=None`, `final_summary=None` salvo cierre) cuando llega un reintento idempotente tardío tras haber avanzado la sesión.

## 2. Archivos creados y modificados

| Archivo | Estado | Líneas | Rol |
| --- | --- | --- | --- |
| `backend/app/core/settings.py` | Modificado | 125 | Parámetro `V2_TURN_EVALUATION_TTL_SECONDS` |
| `backend/app/domain/entities/defense_session.py` | Modificado | 233 | Campos de reserva/heartbeat/estado previo en `DefenseSession` |
| `backend/app/domain/ports/defense_repository_port.py` | Modificado | 95 | Contratos de lock con token, TTL, heartbeat y finalización verificada |
| `backend/app/infrastructure/db/models/defense_session_model.py` | Modificado | 77 | Columnas nullable de lock de evaluación en `defense_sessions` |
| `backend/app/infrastructure/db/models/defense_turn_model.py` | Modificado | 74 | Índice único parcial `uq_defense_turns_session_main_question` |
| `backend/app/infrastructure/db/repositories/sqlalchemy_defense_mappers.py` | Modificado | 108 | Mapeo ORM ↔ Dominio de los 3 campos de lock |
| `backend/app/infrastructure/db/repositories/sqlalchemy_v2_turn_lock_ops.py` | Creado | 211 | Operaciones atómicas de claim, reclaim, touch, finalize y release |
| `backend/app/infrastructure/db/repositories/sqlalchemy_defense_repository.py` | Modificado | 224 | Delegación cohesiva hacia `sqlalchemy_v2_turn_lock_ops.py` |
| `backend/app/infrastructure/db/schema_migrations.py` | Modificado | 151 | Columnas de lock e índice único parcial en `DB_AUTO_CREATE` |
| `backend/alembic/versions/0005_add_v2_defense_turn_fields.py` | Modificado | 105 | Migración reversible `0004 -> 0005` actualizada (SQLite y PostgreSQL) |
| `backend/app/core/v2_session_wiring.py` | Modificado | 177 | `build_v2_dialog_adapter` y `_make_turn_evaluation_heartbeat` |
| `backend/app/core/v2_container_wiring.py` | Modificado | 127 | Re-exportación de `build_v2_dialog_adapter` |
| `backend/app/core/container.py` | Modificado | 285 | Aislamiento `self.v2_dialog_adapter` preservando `self.dialog_adapter` V1 |
| `backend/app/application/dto/aura_v2_turn_dtos.py` | Modificado | 225 | Decisión determinista y reconstrucción histórica en reintentos tardíos |
| `backend/app/application/use_cases/v2_turn_lock_heartbeat.py` | Creado | 42 | Helper `as_utc`, `start_turn_heartbeat`, `stop_turn_heartbeat` |
| `backend/app/application/use_cases/v2_turn_evaluation_helpers.py` | Modificado | 218 | `assert_locked_prompt_matches_command` y rechazo de `heuristic` |
| `backend/app/application/use_cases/submit_v2_defense_turn.py` | Modificado | 270 | Ciclo completo TTL/heartbeat/token/idempotencia |
| `backend/app/presentation/api/v2/routers/aura_v2_session_router.py` | Modificado | 165 | Validación de consistencia cabecera vs cuerpo `Idempotency-Key` |
| `backend/tests/integration/test_aura_v2_turns_migration_and_regression.py` | Modificado | 94 | Verifica columnas de lock e índice único parcial en `0005` |
| `backend/tests/integration/test_aura_v2_turns_stabilization.py` | Creado | 284 | Pruebas TTL, heartbeat, caducidad, heurística V2 vs V1 e idempotencia |

## 3. Resultados de verificación

- **Pruebas dedicadas 5.3C.1:** `.\backend\.venv\Scripts\python.exe -m pytest backend/tests/integration/test_aura_v2_turns_stabilization.py -v` → **4 passed in 3.26s**.
- **Regresión completa backend:** `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q -ra` (ejecutada fuera del sandbox por la prueba SSE loopback) → **código de salida 0, 177 casos aprobados `[100%]` en 30s**, 1 advertencia preexistente (`DeprecationWarning` del adaptador `sqlite3` datetime en Python 3.12 en `test_aura_v2_sessions_resilience.py`).
- No se ejecutaron llamadas reales a Gemini ni pruebas sobre PostgreSQL en vivo.

## 4. Limitaciones pendientes

- `container.py` (285 líneas), `submit_v2_defense_turn.py` (270 líneas) y `test_aura_v2_turns_stabilization.py` (284 líneas) superan levemente las 250 líneas por el código incremental añadido.
- La migración `0005` y los predicados parciales fueron validados en SQLite; conviene ejecutarla en una instancia PostgreSQL de staging antes de despliegue.
- El escenario de fallo tardío con excepción en un worker caducado está garantizado por la misma cláusula `WHERE evaluating_lock_token = :lock_token` en `release_v2_turn_claim`, pero puede añadirse un caso de prueba específico para esa excepción tardía si se requiere cobertura extra.
