# TutoIA V2 — Informe de Implementación Fase 5.1: Motor Backend de Sustentación

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `a61ef60`
- **Estado:** Implementado y verificado localmente (sin commit, sin push y sin avanzar a Fase 5.2).
- **Alcance:** Exclusivamente backend V2. Sin cambios en frontend, sin reproducción TTS, sin turnos ni evaluación todavía, y sin llamadas reales a Gemini.

## 1. Arquitectura implementada (Clean Architecture & SOLID)

- **Dominio (`backend/app/domain/`):**
  - [aura_v2_defense_policy.py](file:///c:/laragon/www/TUTOIA/backend/app/domain/strategies/aura_v2_defense_policy.py) (83 líneas): estrategia académica exclusiva V2 con **exactamente 3 preguntas principales** sobre F-DC-125:
    1. `PROBLEMA_Y_FUNDAMENTACION` (*Problema y fundamentación*)
    2. `METODOLOGIA_Y_DESARROLLO` (*Metodología y desarrollo*)
    3. `RESULTADOS_Y_VALIDACION` (*Resultados y validación*)
  - [aura_v2_ports.py](file:///c:/laragon/www/TUTOIA/backend/app/domain/ports/aura_v2_ports.py) (24 líneas): puerto `V2SessionPlannerPort` independiente del plan de 4 preguntas de V1.
  - [defense_session.py](file:///c:/laragon/www/TUTOIA/backend/app/domain/entities/defense_session.py) (218 líneas): añade `experience_version = "v1"`, `max_follow_ups_per_question = 1` e `idempotency_key = None` con valores retrocompatibles para V1.
  - [defense_repository_port.py](file:///c:/laragon/www/TUTOIA/backend/app/domain/ports/defense_repository_port.py) (34 líneas): consultas `get_session_by_idempotency_key` y `get_active_session_for_document`.
- **Aplicación (`backend/app/application/`):**
  - [aura_v2_session_dtos.py](file:///c:/laragon/www/TUTOIA/backend/app/application/dto/aura_v2_session_dtos.py) (102 líneas): DTOs de entrada y proyección pública segura (`build_v2_session_view`).
  - [create_v2_defense_session.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/create_v2_defense_session.py) (174 líneas): reutiliza el F-DC-125 ya analizado (`document_id`) sin repetir ingesta/análisis, rechaza F-DC-124 (`422`) y documentos inexistentes (`404`), garantiza idempotencia por `Idempotency-Key` y por sesión activa del documento, planifica 3 preguntas en una sola operación y transiciona la sesión a `AURA_SPEAKING`.
  - [get_v2_defense_session.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/get_v2_defense_session.py) (35 líneas): consulta aislada (retorna `404` si la sesión no existe o pertenece a V1).
  - [aura_v2_session_facade.py](file:///c:/laragon/www/TUTOIA/backend/app/application/facades/aura_v2_session_facade.py) (29 líneas): fachada dedicada de sesiones V2.
- **Infraestructura (`backend/app/infrastructure/`):**
  - [gemini_v2_defense_schemas.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/adapters/gemini_v2_defense_schemas.py) (31 líneas): esquema Pydantic v2 propio `V2DefenseSessionPlanSchema` (`min_length=3, max_length=3`, `source_section`, `evaluation_focus`, `custom_vocabulary`).
  - [v2_defense_planner_adapter.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/adapters/v2_defense_planner_adapter.py) (246 líneas): `GeminiV2DefensePlannerAdapter` (1 sola llamada estructurada con failover de modelos), `HeuristicV2DefensePlannerAdapter` (respaldo local de 3 preguntas) y `FallbackV2SessionPlannerAdapter`.
  - [defense_session_model.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/models/defense_session_model.py) (50 líneas), [sqlalchemy_defense_repository.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/repositories/sqlalchemy_defense_repository.py) (175 líneas) y [schema_migrations.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/schema_migrations.py) (38 líneas).
- **Composición y Presentación:**
  - [v2_container_wiring.py](file:///c:/laragon/www/TUTOIA/backend/app/core/v2_container_wiring.py) (192 líneas), [container.py](file:///c:/laragon/www/TUTOIA/backend/app/core/container.py) (259 líneas), [settings.py](file:///c:/laragon/www/TUTOIA/backend/app/core/settings.py) (123 líneas; `V2_MAX_FOLLOW_UPS_PER_QUESTION=1`), [dependencies.py](file:///c:/laragon/www/TUTOIA/backend/app/presentation/api/dependencies.py) (67 líneas), [app_factory.py](file:///c:/laragon/www/TUTOIA/backend/app/presentation/app_factory.py) (45 líneas).
  - [aura_v2_session_http_schemas.py](file:///c:/laragon/www/TUTOIA/backend/app/presentation/api/v2/schemas/aura_v2_session_http_schemas.py) (90 líneas) y [aura_v2_session_router.py](file:///c:/laragon/www/TUTOIA/backend/app/presentation/api/v2/routers/aura_v2_session_router.py) (56 líneas).

## 2. Contratos HTTP V2

### `POST /api/v2/aura/sessions`
- **Header opcional:** `Idempotency-Key`
- **Body:** `{ "document_id": "<uuid>", "jury_profile": "ESTANDAR_UTS" | "TECNICO_RIGUROSO", "max_follow_ups_per_question": 0..3, "idempotency_key": "..." }`
- **Respuestas:**
  - `201 Created`: nueva sesión V2 en estado `AURA_SPEAKING` (`idempotent_reused: false`).
  - `200 OK`: reutilización idempotente de sesión V2 existente (`idempotent_reused: true`, sin nueva llamada IA).
  - `404 Not Found`: `document_id` inexistente o sin análisis completo.
  - `422 Unprocessable Entity`: documento en formato F-DC-124 (V2 solo admite F-DC-125).
  - `409 Conflict`: `idempotency_key` reutilizada para otro documento o versión.

### `GET /api/v2/aura/sessions/{session_id}`
- **Respuestas:** `200 OK` para sesiones V2; `404 Not Found` si no existe o pertenece a V1.
- **Privacidad del payload:** expone únicamente `active_question` (`index`, `thematic_axis`, `question_text`, `source_section`, `is_follow_up`) y los **4 criterios institucionales** (`pertinencia`, `coherencia`, `fundamentacion`, `metodologia` con `code`, `label`, `weight`). **Nunca** expone `planned_questions` futuras ni `evaluation_focus` interno.

## 3. Migración incremental de base de datos

[schema_migrations.py](file:///c:/laragon/www/TUTOIA/backend/app/infrastructure/db/schema_migrations.py) ejecuta `ensure_defense_session_v2_columns(engine)` dentro de `Container.init_db()`:
- Añade de forma idempotente `experience_version VARCHAR(10) NOT NULL DEFAULT 'v1'`, `max_follow_ups_per_question INTEGER NOT NULL DEFAULT 1` e `idempotency_key VARCHAR(120)` + índice único `uq_defense_sessions_idempotency_key` sobre bases preexistentes sin pérdida de datos V1.

## 4. Estimación de llamadas a IA (Gemini)

- **Creación de sesión V2 (`POST /api/v2/aura/sessions`):** **1 sola llamada** estructurada a Gemini (`GeminiV2DefensePlannerAdapter`) cuando no existe sesión activa ni clave idempotente previa; **0 llamadas** en reintentos idempotentes, en `GET /api/v2/aura/sessions/{session_id}` o en modo respaldo heurístico.
- **Reutilización M1:** **0 llamadas** de re-análisis del F-DC-125 (consume `FdcAnalysis` ya persistido).

## 5. Resultados de pruebas

- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **146 passed (100%)** (139 preexistentes + 7 nuevas de Fase 5.1).
  - Unitarias ([test_aura_v2_defense_planner.py](file:///c:/laragon/www/TUTOIA/backend/tests/unit/test_aura_v2_defense_planner.py)): validación de esquema V2 (3 preguntas exactas), llamada única de `GeminiV2DefensePlannerAdapter`, respaldo heurístico V2, `FallbackV2SessionPlannerAdapter` y regresión V1 (4 preguntas intactas).
  - Integración ([test_aura_v2_sessions_api.py](file:///c:/laragon/www/TUTOIA/backend/tests/integration/test_aura_v2_sessions_api.py)): creación/consulta sin re-análisis, privacidad de payload, 4 criterios UTS, idempotencia por clave y por sesión activa, conflicto `409`, rechazo de F-DC-124 (`422`) e inexistente (`404`), aislamiento estricto frente a V1 (`404` en GET V2 sobre sesión V1, V1 mantiene 4 preguntas) y migración incremental SQLite.

## 6. Limitaciones y notas

- `container.py` quedó en **259 líneas** (9 sobre el umbral orientativo de 250) para evitar modificar bloques de V1 o compactar artificialmente.
- No se han ejecutado llamadas reales contra la API de Gemini en esta fase.
- Turnos conversacionales, contrapreguntas dinámicas, reproducción TTS y evaluación final quedan reservados para las siguientes subfases de Fase 5.
