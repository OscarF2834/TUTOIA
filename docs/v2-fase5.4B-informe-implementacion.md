# TutoIA V2 · Fase 5.4B · Interfaz de resultados finales y locución de cierre

Implementada sobre `feat/tutoia-v2`, sin crear ramas, commits ni push, sin nuevas dependencias y sin llamadas reales a Gemini. Mantiene intactos V0/V1 y el diseño visual de AURA.

## 1. Ajuste exclusivo de plantilla de cierre V2 (sin descargas de actas)

- Se agregó `build_v2_defense_closing_message` en `backend/app/domain/strategies/aura_v2_defense_policy.py` con plantillas singular/plural para `APROBADO`, `APLAZADO` y `NO_APROBADO` que comunican calificación preliminar sobre `5.00`, concepto UTS, revisión en pantalla de criterios/fortalezas/mejoras y validación con el jurado docente UTS, **sin mencionar descargas de actas en PDF o Word**.
- `backend/app/application/use_cases/v2_turn_evaluation_helpers.py` usa esta plantilla únicamente para nuevas sesiones V2 completadas.
- `backend/app/domain/entities/rubric.py` (V1) y los registros históricos en base de datos permanecen sin cambios.

## 2. Integración frontend y arquitectura

- **Modelos, puerto y cliente API:** `auraV2.ts`, `auraV2ApiPort.ts`, `auraV2ResultsApiClient.ts` y `TutoiaApiFacade.ts` integran `GET /api/v2/aura/sessions/{session_id}/results` y `POST /api/v2/aura/sessions/{session_id}/results/speech` (sin cuerpo arbitrario), validando `session_id`, `state === "COMPLETED"`, `overall_score` finito, veredicto válido y criterios presentes, sin recalcular notas ni inventar datos.
- **No-retroceso ante reintentos idempotentes históricos:** `pickMostAdvancedSession` (`auraV2TurnRules.ts`) y `useAuraV2TurnEvaluation.ts` impiden que un reintento histórico regrese una sesión ya avanzada o `COMPLETED` a un turno anterior (tanto en respuesta directa como en reconciliación `409`).
- **Recuperación de sesiones `COMPLETED`:** `useAuraV2DefenseSession.ts` detecta `session.state === "COMPLETED"` con `active_question: null` sin tratarlo como error, sin crear sesiones nuevas ni volver a evaluar, y transiciona a `DEFENSE_COMPLETED` mediante `onSessionCompleted`.
- **Controlador de voz y esfera:** `AuraV2VoiceController.ts` extrae `playAuthorizedSessionAudio` para compartir la lógica de `playSessionSpeech` y el nuevo `playClosingSpeech`. `useAuraV2VoicePlayback.ts` expone `playClosingSpeech` sobre el mismo controlador y `telemetryRef`. `auraV2StageSnapshot.ts` y `auraV2DefenseTransitions.ts` animan la esfera en `"hablando"` durante `DEFENSE_CLOSING_SPEECH_STARTED` y regresan a `"finalizado"` en `DEFENSE_CLOSING_SPEECH_ENDED`.
- **Hook independiente `useAuraV2DefenseResults`:** gestiona estados `idle`, `loading`, `ready` y `error`, cancelación con `AbortController`, reintento de consulta (`retryLoad`), locución automática **una sola vez por `sessionId`**, repetición sin solapamientos (`replayClosingSpeech`) y manejo recuperable de audio bloqueado o fallido (`dismissAudioIssue`) sin ocultar resultados.
- **Aislamiento de micrófono:** `useAuraV2DefenseFlow.ts` bloquea captura de micrófono mientras `results.isSpeakingClosing` o `stage === "DEFENSE_COMPLETED"`.
- **Interfaz responsive (`AuraV2DefenseCompletedCard.tsx`):** reemplaza el cierre textual básico con estados de carga/error/éxito, calificación `overallScore / 5.00`, insignia semántica de veredicto (`APROBADO`, `APLAZADO`, `NO APROBADO`), cuadrícula de los 4 criterios UTS con pesos y barras proporcionales, fortalezas, oportunidades de mejora, mensaje de cierre con controles «Repetir cierre» / «Escuchar cierre» / «Continuar leyendo», aviso de validación docente y navegación para cargar otro documento o volver a la bienvenida.

## 3. Archivos creados y modificados

| Archivo | Estado | Líneas | Rol |
| --- | --- | --- | --- |
| `backend/app/domain/strategies/aura_v2_defense_policy.py` | Modificado | 149 | Plantilla de cierre exclusiva V2 sin descargas de actas |
| `backend/app/application/use_cases/v2_turn_evaluation_helpers.py` | Modificado | 241 | Uso de `build_v2_defense_closing_message` al cerrar V2 |
| `backend/tests/integration/test_aura_v2_results_api.py` | Modificado | 213 | Aserciones sin menciones a descarga de actas PDF/Word |
| `frontend/src/domain/models/auraV2.ts` | Modificado | 230 | Tipos `AuraV2Verdict`, `AuraV2ResultCriterion`, `AuraV2DefenseResults` |
| `frontend/src/domain/ports/auraV2ApiPort.ts` | Modificado | 51 | Métodos `getV2DefenseResults` y `synthesizeV2ClosingSpeech` |
| `frontend/src/domain/rules/auraV2TurnRules.ts` | Modificado | 94 | Helper puro `pickMostAdvancedSession` (no-retroceso) |
| `frontend/src/domain/states/auraV2StageSnapshot.ts` | Modificado | 92 | `DEFENSE_COMPLETED` anima `"hablando"` durante el cierre |
| `frontend/src/domain/states/auraV2DefenseTransitions.ts` | Modificado | 121 | Eventos de locución de cierre y recuperación a `DEFENSE_COMPLETED` |
| `frontend/src/domain/states/auraV2StateMachine.ts` | Modificado | 184 | Tipos `DEFENSE_CLOSING_SPEECH_STARTED`/`ENDED` |
| `frontend/src/infrastructure/api/auraV2ResultsApiClient.ts` | Creado | 100 | Clientes HTTP `GET /results` y `POST /results/speech` |
| `frontend/src/infrastructure/api/TutoiaApiFacade.ts` | Modificado | 256 | Exposición de métodos de resultados y TTS de cierre |
| `frontend/src/infrastructure/audio/AuraV2VoiceController.ts` | Modificado | 272 | Helper compartido y `playClosingSpeech` |
| `frontend/src/presentation/hooks/useAuraV2VoicePlayback.ts` | Modificado | 181 | Exposición de `playClosingSpeech` |
| `frontend/src/presentation/hooks/useAuraV2TurnEvaluation.ts` | Modificado | 197 | Aplicación de `pickMostAdvancedSession` en éxito y reconciliación |
| `frontend/src/presentation/hooks/useAuraV2DefenseSession.ts` | Modificado | 263 | Recuperación limpia de sesiones `COMPLETED` con `activeQuestion: null` |
| `frontend/src/presentation/hooks/useAuraV2DefenseResults.ts` | Creado | 216 | Hook independiente de consulta, reintento y cierre TTS único |
| `frontend/src/presentation/hooks/useAuraV2DefenseFlow.ts` | Modificado | 185 | Conexión de resultados, cierre TTS y bloqueo de micrófono |
| `frontend/src/presentation/hooks/useAuraV2Experience.ts` | Modificado | 312 | `playClosingSpeech`, `isCompletedStage` y replay en dock |
| `frontend/src/presentation/components/features/v2/AuraV2DefenseCompletedCard.tsx` | Modificado | 230 | UI responsive de resultados finales y aviso docente |
| `frontend/src/presentation/components/features/v2/AuraV2DefenseStage.tsx` | Modificado | 285 | Paso de `defenseResults` hacia la tarjeta final |
| `frontend/src/presentation/pages/AuraV2Page.tsx` | Modificado | 189 | Etapa 6, subtítulos de esfera y estado del dock |
| `frontend/tests/run_v2_results_tests.mjs` | Creado | 246 | Pruebas de 3 veredictos, no-retroceso, recuperación, error/reintento y TTS |
| `frontend/tests/run_v2_tests.mjs` | Modificado | 873 | Registro de `runResultsPhaseTests` |

## 4. Resultados de verificación

- **TypeScript (`tsc --noEmit -p .`):** código de salida `0`.
- **Pruebas frontend V2 (`npm run test:v2`):** código de salida `0`, **10 bloques aprobados**, incluyendo `[PASS] Resultados V2 (5.4B): 3 veredictos, no-retroceso, recuperación COMPLETED, error/reintento y cierre TTS único`.
- **Build de producción (`npm run build`):** código de salida `0`, `vite build` completado en `7.00s` (`dist/assets/index-C7xEoTV_.js` 437.75 kB).
- **Regresión completa backend (`pytest backend/tests -q -ra`, fuera del sandbox por SSE loopback):** código de salida `0`, **182 casos aprobados `[100%]` en 26s** (1 advertencia preexistente `DeprecationWarning` de `sqlite3` en Python 3.12). Nota: una ejecución previa simultánea con `vite build` reportó un desfase de temporización transitorio (`200` vs `201`) en la prueba preexistente `test_slow_planning_exceeding_ttl_is_kept_alive_by_heartbeat_and_never_duplicates`, que aprobó determinísticamente al ejecutarse en solitario.

## 5. Limitaciones pendientes

- Algunos archivos incrementales (`TutoiaApiFacade.ts`: 256, `useAuraV2DefenseSession.ts`: 263, `AuraV2VoiceController.ts`: 272, `AuraV2DefenseStage.tsx`: 285, `useAuraV2Experience.ts`: 312) superan las 250 líneas por adiciones acumuladas; todos los archivos nuevos creados en 5.4B están por debajo de 250 líneas.
- Las pruebas automatizadas se ejecutaron con proveedores simulados; falta validación visual y auditiva manual en navegador real con Edge TTS / Gemini.
