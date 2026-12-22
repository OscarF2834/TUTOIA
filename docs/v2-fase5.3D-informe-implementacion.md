# TutoIA V2 · Fase 5.3D · Integración frontend del ciclo completo de sustentación

Base de referencia en `feat/tutoia-v2` sobre el commit `800c83b` (sin crear ramas, sin commit ni push). Integra el envío de respuestas transcritas contra `POST /api/v2/aura/sessions/{session_id}/turns`, el avance conversacional (`FOLLOW_UP`, `NEXT_QUESTION`, `COMPLETED`), la reconciliación ante conflictos `409` y el cierre textual básico, reservando la pantalla de resultados y la locución final para la Fase 5.4. Sin cambios en V0/V1, sin nuevas dependencias y sin consumo real de Gemini.

## 1. Compatibilidad de migración `0005` con la base local

Se inspeccionó `backend/tutoia_dev.db` en modo solo lectura y se probó la migración sobre una copia temporal sin alterar ni borrar datos:

- **Esquema existente:** `tutoia_dev.db` ya contiene todas las columnas e índices de `0005` (`defense_sessions`: `evaluating_lock_token`, `evaluating_lock_heartbeat_at`, `evaluating_previous_state`; `defense_turns`: `idempotency_key`, `ai_fallback_used`, `evaluation_model_used` e índices `uq_defense_turns_session_turn_number`, `uq_defense_turns_session_idempotency`, `uq_defense_turns_session_main_question`).
- **Integridad de datos:** 4 sesiones, 7 turnos, 0 turnos principales duplicados y 0 sesiones bloqueadas en `EVALUATING_TURN`.
- **Observación Alembic:** la tabla `alembic_version` está vacía (`[]`) porque el esquema fue creado mediante `DB_AUTO_CREATE=true`. Por ello, ejecutar `alembic upgrade head` directamente falla intentando reaplicar `0001`; en cambio, ejecutar `alembic stamp 0004` seguido de `alembic upgrade head` (validado en la copia) marca `0005 (head)` limpiamente preservando las 4 sesiones y 7 turnos sin pérdida de datos.

## 2. Arquitectura y flujo implementado

- **Dominio y contrato seguro:** `auraV2.ts` añade `DEFENSE_EVALUATING_TURN`, `DEFENSE_COMPLETED`, `AuraV2TurnDecision`, `AuraV2TurnRequest` y `AuraV2TurnResult` omitiendo deliberadamente puntajes parciales, criterios y retroalimentación interna. `auraV2TurnRules.ts` encapsula la clasificación de fallos (`retry`, `reconcile`, `rejected`, `fatal`) y la aplicación de transiciones sobre `AuraV2DefenseSession`.
- **Cliente API y puerto:** `IAuraV2ApiPort.submitV2Turn`, `auraV2TurnApiClient.ts` y `TutoiaApiFacade.submitV2Turn` envían `POST /api/v2/aura/sessions/{session_id}/turns` con `Idempotency-Key` en cabecera y `idempotency_key` en cuerpo (`input_mode: "AUDIO"`), validando consistencia de `session_id`, `question_index`, `is_follow_up` y `decision` sin volver a enviar ni transcribir audio.
- **Máquina de estados modularizada:** `auraV2StageSnapshot.ts`, `auraV2DefenseTransitions.ts` y `auraV2StateMachine.ts` incorporan `DEFENSE_EVALUATING_TURN` (`visualState: "analizando"`) y `DEFENSE_COMPLETED` (`visualState: "finalizado"`).
- **Hook independiente `useAuraV2TurnEvaluation`:** genera una clave de idempotencia estable por respuesta (`buildTurnIdempotencyKey`), impide envíos duplicados, conserva audio y transcripción ante fallos recuperables (`502`/red/timeout) para reintentar con la misma clave, bloquea reenvíos idénticos tras `422` (`rejected`) y ante `409` o respuesta inconsistente reconcilia la sesión mediante `GET /api/v2/aura/sessions/{session_id}`.
- **Coordinación sin solapamientos:** `useAuraV2DefenseFlow` y `useAuraV2DefenseSession` (`advanceSession`, `finishSession`) limpian la captura anterior únicamente al confirmarse o reconciliarse el turno. Ante `FOLLOW_UP` o `NEXT_QUESTION` se actualiza la pregunta activa del backend y se narra por el TTS existente; ante `COMPLETED` se detiene cualquier voz y se muestra el cierre textual básico (`AuraV2DefenseCompletedCard`).
- **Interfaz visual:** `AuraV2TranscriptPanel` añade «Enviar respuesta» / «Reintentar envío» solo con transcripción lista; `AuraV2CapturePanel` muestra el estado de AURA analizando y bloquea acciones incompatibles; `AuraV2DefenseStage` muestra la insignia «Contrapregunta» cuando `isFollowUp` es verdadero, avisos de sincronización y deshabilita «Repetir pregunta» durante evaluación o al finalizar.

## 3. Archivos creados y modificados

| Archivo | Estado | Líneas | Rol |
| --- | --- | --- | --- |
| `frontend/src/domain/models/auraV2.ts` | Modificado | 203 | Etapas y contratos de turno sin calificaciones parciales |
| `frontend/src/domain/ports/auraV2ApiPort.ts` | Modificado | 44 | Contrato `submitV2Turn` en `IAuraV2ApiPort` |
| `frontend/src/domain/rules/auraV2TurnRules.ts` | Creado | 76 | Reglas puras de fallos, identidad de pregunta y transición |
| `frontend/src/domain/states/auraV2StageSnapshot.ts` | Creado | 92 | Derivación de `visualState` (`analizando` / `finalizado`) |
| `frontend/src/domain/states/auraV2DefenseTransitions.ts` | Creado | 109 | Transiciones de etapa 5 incluyendo envío y cierre de turno |
| `frontend/src/domain/states/auraV2StateMachine.ts` | Modificado | 182 | Orquestación principal de estados V2 |
| `frontend/src/infrastructure/api/auraV2TurnApiClient.ts` | Creado | 109 | Cliente HTTP `POST /turns` y validación de consistencia |
| `frontend/src/infrastructure/api/TutoiaApiFacade.ts` | Modificado | 248 | Exposición de `submitV2Turn` en la fachada API |
| `frontend/src/presentation/utils/auraV2DefenseSessionUtils.ts` | Creado | 65 | Generación de claves idempotentes y utilidades de sesión |
| `frontend/src/presentation/hooks/useAuraV2DefenseSession.ts` | Modificado | 249 | Métodos `advanceSession` y `finishSession` |
| `frontend/src/presentation/hooks/useAuraV2TurnEvaluation.ts` | Creado | 192 | Hook independiente de envío, reintento y reconciliación |
| `frontend/src/presentation/hooks/useAuraV2DefenseFlow.ts` | Modificado | 154 | Integración de captura, transcripción, turno y TTS |
| `frontend/src/presentation/hooks/useAuraV2Experience.ts` | Modificado | 305 | Bloqueo de `handleReplay` en evaluación y finalización |
| `frontend/src/presentation/components/features/v2/AuraV2DefenseCompletedCard.tsx` | Creado | 54 | Cierre textual básico sin resultados ni locución final |
| `frontend/src/presentation/components/features/v2/AuraV2TranscriptPanel.tsx` | Modificado | 77 | Botón «Enviar respuesta» / «Reintentar envío» y alertas |
| `frontend/src/presentation/components/features/v2/AuraV2CapturePanel.tsx` | Modificado | 202 | Estado «AURA está analizando tu respuesta…» y bloqueo |
| `frontend/src/presentation/components/features/v2/AuraV2DefenseStage.tsx` | Modificado | 281 | Insignia de contrapregunta, cierre y bloqueo de controles |
| `frontend/src/presentation/pages/AuraV2Page.tsx` | Modificado | 183 | Etiquetas de esfera, etapa y dock en evaluación y cierre |
| `frontend/tests/run_v2_turn_tests.mjs` | Creado | 282 | Pruebas de ciclo completo con proveedores simulados |
| `frontend/tests/run_v2_tests.mjs` | Modificado | 871 | Registro de `runTurnCycleTests` en `npm run test:v2` |

## 4. Resultados de verificación

- **TypeScript (`tsc --noEmit -p .`):** código de salida `0`.
- **Pruebas frontend V2 (`npm run test:v2`):** código de salida `0`, **9 bloques aprobados**, incluyendo `[PASS] Ciclo de turnos V2 (5.3D): FOLLOW_UP, 502+reintento idempotente, duplicados, 409 reconciliado y COMPLETED`.
- **Compilación de producción (`npm run build`):** código de salida `0`, `vite build` completado en `8.23s` (`dist/assets/index-DtcfZxB9.js` 423.83 kB).
- **Regresión completa backend (`pytest backend/tests -q -ra`, fuera del sandbox por SSE loopback):** código de salida `0`, **177 casos aprobados `[100%]` en 30s**, 1 advertencia preexistente (`DeprecationWarning` de `sqlite3` en Python 3.12).

## 5. Limitaciones y preparación para Fase 5.4

- No se muestran calificaciones parciales ni resumen final en `DEFENSE_COMPLETED`; la consulta, visualización de resultados de la rúbrica UTS y la locución de cierre quedan reservadas para la Fase 5.4.
- `AuraV2DefenseStage.tsx` (281 líneas), `useAuraV2Experience.ts` (305 líneas) y `run_v2_turn_tests.mjs` (282 líneas) superan levemente las 250 líneas; todos los nuevos módulos de dominio, API y hooks están en `<= 250` líneas.
- Las pruebas automatizadas se ejecutaron con proveedores simulados sin consumo real de Gemini ni validación interactiva con micrófono físico.
