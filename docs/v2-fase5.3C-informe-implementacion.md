# TutoIA V2 · Fase 5.3C · Evaluación conversacional de turnos (Backend)

Base de referencia en `feat/tutoia-v2` sobre el commit `0a957f4` (sin commit ni push). Se implementa exclusivamente el backend para evaluar respuestas textuales previamente transcritas en V2, reutilizando el análisis F-DC-125, la rúbrica institucional UTS y los adaptadores existentes, manteniendo intactos V0/V1 y sin modificar el frontend ni agregar dependencias.

## 1. Arquitectura y decisiones de diseño

- **Cero re-transcripción:** `POST /api/v2/aura/sessions/{session_id}/turns` consume únicamente el texto ya transcrito (`transcript_text`), el índice activo (`question_index` en `0..2`), `is_follow_up`, `input_mode` (`AUDIO` | `TEXT`) e `idempotency_key` opcional (cuerpo o cabecera `Idempotency-Key`), sin invocar `SpeechSttPort`.
- **Concurrencia e idempotencia atómica:** `SqlAlchemyDefenseRepository.claim_session_for_turn_evaluation` transiciona condicionalmente la sesión de `AURA_SPEAKING` o `LISTENING_STUDENT` a `EVALUATING_TURN` verificando `experience_version = "v2"` y `current_question_index`. Solicitudes simultáneas con la misma clave esperan cooperativamente y reutilizan el turno persistido (`HTTP 200`, `idempotent_reused: true`). Conflictos con distinta respuesta o índice devuelven `HTTP 409`.
- **Límite configurable de contrapreguntas y 3 ejes:** `build_and_apply_v2_turn_decision` contabiliza `follow_up_count_for_current_question(previous_turns) + (1 if cmd.is_follow_up else 0)` frente a `max_follow_ups_per_question`, evitando disparar contrapreguntas adicionales al responder la última permitida.
- **Recuperación segura sin inventar calificaciones:** `extract_verified_rubric_scores` exige los 4 criterios UTS (`pertinencia`, `coherencia`, `fundamentacion`, `metodologia`), finitos en `[0.0, 5.0]` y con justificación no vacía. Ante fallos de validación o proveedor (`AiResponseValidationError` / `AiProviderUnavailableError`), se restaura el estado previo en BD, no se guarda el turno y el usuario puede reintentar con la misma clave (`HTTP 502`).
- **Privacidad académica:** las respuestas excluyen `planned_questions` futuras y `evaluation_focus`; `overall_score` y `final_summary` se exponen únicamente cuando `state == COMPLETED`.

## 2. Contrato HTTP

- **Endpoint:** `POST /api/v2/aura/sessions/{session_id}/turns` (`Cache-Control: no-store`)
- **Entrada JSON (`SubmitV2TurnRequestSchema`):** `question_index` (`0..2`), `is_follow_up` (`bool`), `transcript_text` (`1..8000` caracteres, mínimo `DEFENSE_MIN_WORDS` palabras), `input_mode` (`"AUDIO"` | `"TEXT"`), `idempotency_key` opcional (o cabecera `Idempotency-Key`).
- **Salida JSON (`V2TurnSubmissionResponseSchema`):** `201 Created` para turno nuevo o `200 OK` si `idempotent_reused == true`; incluye `session_id`, `state`, `decision` (`FOLLOW_UP` | `NEXT_QUESTION` | `COMPLETED`), `current_question_index`, `total_questions` (`3`), `max_follow_ups_per_question`, `follow_ups_used_on_question`, `active_question`, `evaluation_criteria`, `evaluated_turn`, `overall_score`, `final_summary`, `idempotent_reused`, `ai_fallback_used`, `evaluation_model_used`.
- **Códigos de error:** `404` (sesión inexistente o V1), `409` (estado inválido, pregunta/contrapregunta desfasada, conflicto de clave idempotente o concurrencia), `422` (esquema o transcripción demasiado corta), `502` (fallo de proveedor o rúbrica incompleta).

## 3. Archivos creados y modificados

| Archivo | Estado | Líneas | Rol |
| --- | --- | --- | --- |
| `backend/app/domain/entities/defense_session.py` | Modificado | 230 | Campos de idempotencia/modelo en `DefenseTurn` y conteo de contrapreguntas V2 |
| `backend/app/domain/ports/defense_repository_port.py` | Modificado | 68 | Contratos `get_turn_by_idempotency_key`, `claim_session_for_turn_evaluation` y liberación |
| `backend/app/infrastructure/db/models/defense_turn_model.py` | Modificado | 66 | Columnas e índices únicos `(session_id, turn_number)` y `(session_id, idempotency_key)` |
| `backend/app/infrastructure/db/repositories/sqlalchemy_defense_mappers.py` | Creado | 105 | Mapeadores ORM ↔ Dominio para sesiones, resúmenes y turnos |
| `backend/app/infrastructure/db/repositories/sqlalchemy_defense_repository.py` | Modificado | 211 | Reserva atómica de turno, liberación segura y consulta idempotente |
| `backend/app/infrastructure/db/schema_migrations.py` | Modificado | 136 | Migración incremental segura de columnas e índices en `defense_turns` |
| `backend/alembic/versions/0005_add_v2_defense_turn_fields.py` | Creado | 70 | Migración reversible `0004 -> 0005` compatible con SQLite y PostgreSQL |
| `backend/app/application/dto/aura_v2_turn_dtos.py` | Creado | 182 | Comandos y vistas públicas V2 con reglas de privacidad |
| `backend/app/application/use_cases/v2_turn_evaluation_helpers.py` | Creado | 183 | Validación estricta UTS, decisión de transición y eventos de dominio |
| `backend/app/application/use_cases/submit_v2_defense_turn.py` | Creado | 250 | Caso de uso `SubmitV2DefenseTurnUseCase` |
| `backend/app/application/facades/aura_v2_session_facade.py` | Modificado | 67 | Método `submit_turn` conectado al caso de uso V2 |
| `backend/app/core/v2_session_wiring.py` | Creado | 136 | Ensamblaje de planificador y fachada de sesión V2 |
| `backend/app/core/v2_container_wiring.py` | Modificado | 126 | Cableado TTS/rate-limiter V2 y re-exportación de fachada |
| `backend/app/core/container.py` | Modificado | 267 | Inyección de `dialog_adapter` y `DEFENSE_MIN_WORDS` en V2 (+2 líneas) |
| `backend/app/presentation/api/v2/schemas/aura_v2_turn_http_schemas.py` | Creado | 147 | Esquemas Pydantic v2 de entrada/salida de turnos V2 |
| `backend/app/presentation/api/v2/routers/aura_v2_session_router.py` | Modificado | 155 | Ruta `POST /api/v2/aura/sessions/{session_id}/turns` |
| `backend/tests/unit/test_aura_v2_turn_evaluation.py` | Creado | 248 | Pruebas unitarias de límites `0/1/2`, errores del proveedor y estados |
| `backend/tests/integration/test_aura_v2_turns_api.py` | Creado | 252 | Pruebas HTTP 3 preguntas, idempotencia, concurrencia y recuperación `502` |
| `backend/tests/integration/test_aura_v2_turns_migration_and_regression.py` | Creado | 76 | Migración Alembic `0005` (`upgrade`/`downgrade`) y regresión V1 (4 preguntas) |

## 4. Resultados de pruebas

Todas las pruebas se ejecutaron en SQLite con adaptadores simulados (`FakeAiAnalyzer`, `FakeDefenseDialogAdapter`, `FakeTtsAdapter`, `FakeSttAdapter` y `HeuristicV2DefensePlannerAdapter`), sin consumo real de Gemini:

- **Pruebas dedicadas 5.3C:** `.\backend\.venv\Scripts\python.exe -m pytest backend/tests/unit/test_aura_v2_turn_evaluation.py backend/tests/integration/test_aura_v2_turns_api.py backend/tests/integration/test_aura_v2_turns_migration_and_regression.py -v` → **6 passed in 3.78s**.
- **Regresión completa backend:** `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q -ra` (fuera del sandbox por prueba SSE loopback) → **código de salida 0, 173 casos aprobados `[100%]` en 22s**, 1 advertencia preexistente de obsolescencia `sqlite3` datetime adapter en Python 3.12.

## 5. Estimación de consumo IA y riesgos pendientes

- **Llamadas IA por turno evaluado:** exactamente **1** llamada a `evaluate_turn` por turno válido nuevo; **0** en reintentos idempotentes, respuestas cortas o estados rechazados. Para una sesión típica con 3 preguntas y `V2_MAX_FOLLOW_UPS_PER_QUESTION=1`, el máximo de evaluaciones de turno es **6** (3 principales + hasta 3 contrapreguntas).
- **Riesgos y limitaciones:**
  - Si el proceso cae abruptamente con una sesión en `EVALUATING_TURN` antes de alcanzar el `rollback`, una sesión puede permanecer bloqueada hasta implementar limpieza TTL análoga a `PREPARING`.
  - No se probó en vivo contra PostgreSQL ni con cuotas reales de `GeminiDefenseDialogAdapter`.
  - `container.py` (267 líneas) y `test_aura_v2_turns_api.py` (252 líneas) superan levemente las 250 líneas; todos los módulos nuevos de producción están en `<= 250` líneas.
