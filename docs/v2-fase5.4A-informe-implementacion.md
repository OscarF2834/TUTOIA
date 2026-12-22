# TutoIA V2 · Fase 5.4A · Consolidación y consulta de resultados finales (Backend)

Implementada exclusivamente en backend sobre `feat/tutoia-v2`, sin crear ramas, commits ni push, sin modificar el frontend, sin agregar dependencias y sin realizar llamadas reales a Gemini. La rúbrica institucional UTS y el comportamiento de V0/V1 permanecen intactos.

## 1. Contratos HTTP

- **`GET /api/v2/aura/sessions/{session_id}/results`** (`200 OK`, `Cache-Control: no-store`):
  - Exclusivo para sesiones V2 en estado `COMPLETED` con `final_summary` y `overall_score` persistidos.
  - Devuelve en modo estrictamente de solo lectura: `session_id`, `document_id`, `state`, `jury_profile`, `total_questions`, `total_turns_evaluated`, `overall_score`, `verdict`, `criteria` (`code`, `label`, `weight`, `average_score` para los 4 criterios UTS), `criteria_averages`, `strengths`, `improvements`, `closing_message`, `human_in_the_loop_notice` y `completed_at`.
  - No modifica calificaciones, no actualiza la sesión y no realiza llamadas a Gemini.
- **`POST /api/v2/aura/sessions/{session_id}/results/speech`** (`200 OK`, `Cache-Control: no-store`):
  - No acepta texto arbitrario del cliente: lee exclusivamente `session.final_summary.closing_message` persistido en BD.
  - Normaliza con `normalize_v2_speech_text`, aplica el límite `MAX_SESSION_SPEECH_CHARS` y `rate_limiter`, devuelve audio con `X-Tutoia-V2-Script-Id: SESSION_CLOSING` y ante fallo de proveedor retorna `502` con `X-Tutoia-Speech-Fallback: browser_speech_synthesis`.
  - Repetir la locución no altera puntajes ni re-evalúa la sesión.
- **`GET /api/v2/aura/sessions/{session_id}` en sesiones completadas:**
  - `build_v2_session_view` devuelve `state: "COMPLETED"`, `active_question: null` y `completed_at`, permitiendo recuperar una sustentación finalizada sin iniciar una nueva.
- **`POST /api/v2/aura/sessions/{session_id}/speech`:** conserva el rechazo `409 Conflict` para sesiones `COMPLETED` (regresión Fase 5.2.1).
- **Códigos de rechazo:** `404` para sesiones V1 o inexistentes; `409` (`DEFENSE_SESSION_NOT_COMPLETED`) para sesiones V2 no finalizadas en `/results` y `/results/speech`; `422` si el mensaje de cierre excede el límite de síntesis; `429` si excede cuota de voz.

## 2. Consolidación multi-turno sin llamadas extra a IA

- `TurnRubricEvaluation` añade `strengths: list[str]` e `improvements: list[str]` con valores por defecto vacíos (retrocompatible con V1 y registros JSON previos sin requerir migración de base de datos).
- Al persistir cada turno V2, `build_and_apply_v2_turn_decision` almacena las fortalezas y aspectos por mejorar reales devueltos por `evaluate_turn` para ese turno.
- Al completar la sesión V2 y al consultar `GET /results`, `deduplicate_feedback_items` consolida cronológicamente las listas de **todos** los turnos junto con `final_summary`, normalizando espacios, ignorando cadenas vacías y eliminando duplicados sin distinguir mayúsculas/minúsculas. Nunca inventa observaciones.

## 3. Efecto de las contrapreguntas sobre la ponderación final

El algoritmo vigente (`SubmitDefenseTurnUseCase._build_final_summary`) calcula el promedio de cada criterio UTS **como media aritmética plana sobre todos los turnos evaluados**, tratando cada turno principal y cada contrapregunta con el mismo peso:

- **Algoritmo actual (por turno):** con `Q0 principal = 2.0`, `Q0 contrapregunta = 4.0`, `Q1 = 4.0` y `Q2 = 4.0` (4 turnos en total), el promedio por criterio y la nota final es `(2.0 + 4.0 + 4.0 + 4.0) / 4 = 3.50`.
- **Alternativa equitativa por pregunta principal (no implementada):** promediando primero dentro de cada eje y luego entre los 3 ejes principales, el resultado sería `((2.0 + 4.0) / 2 + 4.0 + 4.0) / 3 = 3.67` (diferencia de `0.17` puntos en este ejemplo).
- **Decisión:** en cumplimiento de las reglas de la fase, **no se modificó** la fórmula institucional ni la rúbrica UTS.

## 4. Archivos creados y modificados

| Archivo | Estado | Líneas | Rol |
| --- | --- | --- | --- |
| `backend/app/domain/entities/defense_session.py` | Modificado | 235 | Campos opcionales `strengths`/`improvements` en `TurnRubricEvaluation` |
| `backend/app/infrastructure/db/repositories/sqlalchemy_defense_mappers.py` | Modificado | 110 | Lectura retrocompatible de `strengths`/`improvements` desde JSON |
| `backend/app/application/dto/aura_v2_results_dtos.py` | Creado | 100 | Deduplicación multi-turno y vista de solo lectura `V2DefenseResultsView` |
| `backend/app/application/dto/aura_v2_session_dtos.py` | Modificado | 109 | `active_question=None` al recuperar sesiones V2 en `COMPLETED` |
| `backend/app/application/use_cases/v2_turn_evaluation_helpers.py` | Modificado | 234 | Persistencia por turno y consolidación al cerrar sesión V2 |
| `backend/app/application/use_cases/get_v2_defense_results.py` | Creado | 48 | Caso de uso `GetV2DefenseResultsUseCase` (solo lectura) |
| `backend/app/application/use_cases/synthesize_v2_session_speech.py` | Modificado | 152 | Helper común y `execute_closing_async` para `SESSION_CLOSING` |
| `backend/app/application/facades/aura_v2_session_facade.py` | Modificado | 83 | Métodos `get_results` y `synthesize_closing_speech_async` |
| `backend/app/core/v2_session_wiring.py` | Modificado | 182 | Inyección de `GetV2DefenseResultsUseCase` en la fachada V2 |
| `backend/app/presentation/api/v2/schemas/aura_v2_results_http_schemas.py` | Creado | 64 | Esquemas Pydantic v2 de salida para `/results` |
| `backend/app/presentation/api/v2/routers/aura_v2_session_router.py` | Modificado | 206 | Rutas `GET /{session_id}/results` y `POST /{session_id}/results/speech` |
| `backend/tests/unit/test_aura_v2_results.py` | Creado | 199 | Pruebas unitarias de consolidación, ponderación y rechazos |
| `backend/tests/integration/test_aura_v2_results_api.py` | Creado | 210 | Pruebas HTTP de resultados, cierre TTS, solo lectura y aislamiento V1 |

Todos los archivos creados y modificados cumplen el límite de 250 líneas.

## 5. Resultados de verificación

- **Pruebas dedicadas 5.4A:** `.\backend\.venv\Scripts\python.exe -m pytest backend/tests/unit/test_aura_v2_results.py backend/tests/integration/test_aura_v2_results_api.py -v` → **5 passed in 0.98s**.
- **Regresión completa backend:** `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q -ra` (fuera del sandbox por SSE loopback) → **código de salida 0, 182 casos aprobados `[100%]` en 25s**, 1 advertencia preexistente (`DeprecationWarning` de `sqlite3` datetime adapter en Python 3.12).
- No se realizaron llamadas reales a Gemini ni modificaciones al frontend.

## 6. Limitaciones pendientes

- Las sesiones V2 completadas **antes** de la Fase 5.4A no contienen `strengths`/`improvements` por turno en su JSON persistido, por lo que al consultar `/results` mostrarán únicamente las observaciones que quedaron registradas en `final_summary`.
- Si el equipo académico desea cambiar el promedio plano por turno a una ponderación equitativa por eje principal, deberá aprobarse explícitamente como cambio de regla de evaluación.
- Queda pendiente para la Fase 5.4B la vista y locución de resultados finales en el frontend.
