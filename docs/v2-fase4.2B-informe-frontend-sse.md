# TutoIA V2 — Informe de Implementación de Fase 4.2B: Frontend SSE y Narración Contextual

> **Rama:** `feat/tutoia-v2` (base `0012ccd`)  
> **Backend y V0/V1:** Sin modificaciones (`0` archivos tocados en `backend/` ni en V0/V1)  
> **Dependencias nuevas / Gemini real:** `0` paquetes añadidos · `0` llamadas reales a Gemini  
> **Estado Git:** Implementación lista sin commit ni push (en espera de aprobación)

## 1. Arquitectura implementada
- **Transporte SSE (`infrastructure/api/`):** `requestV2FdcUploadStream` en `auraV2ApiClient.ts` invoca `POST /api/v2/aura/fdc/upload-stream` mediante `fetch`, `FormData` (`file`, `fdc_type="FDC_125"`), `ReadableStream` (`getReader()`), `TextDecoder("utf-8", { stream: true })` y `AbortController`, expuesto exclusivamente a través de `TutoiaApiFacade.streamFdcAnalysis(...)`.
- **Parser incremental (`auraV2SseParser.ts`):** Tolerante a fragmentación arbitraria (`\r\n\r\n` y `\n\n`, bloques cortados entre chunks), deduplica por `event_id`, ignora eventos fuera de orden (`seq <= lastSeq`), ignora eventos posteriores al terminal (`analysis_completed` / `analysis_error`), valida JSON/campos requeridos y detecta cierres inesperados sin evento terminal (`SSE_INCOMPLETE_STREAM`).
- **Orquestación (`useAuraV2Analysis.ts` + `useAuraV2Experience.ts`):** Protege contra envíos duplicados (guardia `abortRef.current`), ignora respuestas tardías (`runIdRef`), recupera metadatos persistidos vía `tutoiaApi.getFdcById(document_id)` sin repetir Gemini, y soporta reintento de lectura de metadatos ante fallo transitorio.

## 2. Archivos creados y modificados (todos ≤ 250 líneas)
| Archivo | Líneas | Tipo | Propósito |
| :--- | :---: | :--- | :--- |
| `frontend/src/domain/models/auraV2.ts` | 115 | Modificado | Añade etapas `ANALYZING_DOCUMENT`, `DOCUMENT_SUMMARY`, `AuraV2SseEventType`, `AuraV2SseEvent` y `AuraV2AnalysisProgress`. |
| `frontend/src/domain/ports/auraV2ApiPort.ts` | 19 | Modificado | Añade `streamFdcAnalysis` a `IAuraV2ApiPort`. |
| `frontend/src/domain/rules/auraV2Scripts.ts` | 130 | Modificado | Añade `AURA_V2_SSE_LABELS` (sin narrar objetivos/metodología), `sanitizeTitleForV2Speech`, `formatAuthorsForV2Speech` y respaldo dinámico. |
| `frontend/src/domain/states/auraV2StateMachine.ts` | 219 | Modificado | Añade `START_ANALYSIS`, `CANCEL_ANALYSIS`, `ANALYSIS_SUCCEEDED`, `ANALYSIS_FAILED`, `SUMMARY_SPEECH_STARTED`, `SUMMARY_SPEECH_ENDED`. |
| `frontend/src/infrastructure/api/auraV2SseParser.ts` | 114 | Creado | Parser SSE incremental, deduplicación, orden y detección de evento terminal. |
| `frontend/src/infrastructure/api/auraV2ApiClient.ts` | 100 | Modificado | Cliente `requestV2FdcUploadStream` con errores previos al stream (`ApiHttpError`) y limpieza de reader. |
| `frontend/src/infrastructure/api/TutoiaApiFacade.ts` | 217 | Modificado | Delega `streamFdcAnalysis` al cliente V2 manteniendo contratos públicos. |
| `frontend/src/presentation/components/features/v2/AuraV2AnalysisSummary.tsx` | 135 | Creado | Vista minimalista de progreso real (sin porcentajes) con cancelación y resumen final (título, autores, coherencia, focos y reintento de metadatos). |
| `frontend/src/presentation/hooks/useAuraV2Analysis.ts` | 194 | Creado | Hook cohesivo para streaming SSE, recuperación `getFdcById`, cancelación y narración contextual. |
| `frontend/src/presentation/hooks/useAuraV2Experience.ts` | 246 | Modificado | Integra `useAuraV2Analysis` con `AuraV2VoiceController` evitando superposición de voces. |
| `frontend/src/presentation/pages/AuraV2Page.tsx` | 98 | Modificado | Enruta entre bienvenida, carga, análisis SSE y resumen F-DC-125. |
| `frontend/tests/run_v2_tests.mjs` | — | Modificado | Pruebas de máquina de estados 4.2B, parser SSE fragmentado/duplicado/incompleto y helpers de metadatos. |

## 3. Transiciones y sincronización visual/vocal
- `DOCUMENT_SELECTED` → `START_ANALYSIS` → `ANALYZING_DOCUMENT` (esfera `analizando`; etiqueta dinámica tomada de `AURA_V2_SSE_LABELS[event]`, sin porcentajes ni timers falsos).
- Al recibir **`analysis_started`**, se reproduce `ANALYSIS_STARTED` de forma **no bloqueante** (`onPlayScript`, una sola vez por `runId`) mientras el stream continúa leyendo.
- Al llegar **`analysis_completed`**, se cancela inmediatamente cualquier locución anterior (`onStopSpeech()`), se transiciona a `DOCUMENT_SUMMARY` y se llama `getFdcById(document_id)`. Con los datos reales recuperados se reproduce `ANALYSIS_COMPLETED_WITH_METADATA` (título + autores saneados); si falla la lectura o no hay título válido, se usa `ANALYSIS_COMPLETED_GENERIC`.
- No se utilizan `ANALYSIS_REVIEWING_OBJECTIVES` ni `ANALYSIS_REVIEWING_METHODOLOGY` porque el backend actual no emite eventos reales diferenciados para esas subetapas.
- `CANCEL_ANALYSIS` aborta el stream, detiene el audio y regresa limpiamente a `DOCUMENT_SELECTED` conservando el archivo.

## 4. Resultados y evidencias de pruebas
| Verificación | Comando | Resultado real |
| :--- | :--- | :--- |
| **Pruebas unitarias V2 frontend** | `cd frontend && npm run test:v2` | **`PASS`**: `auraV2StateMachine` (bienvenida + 4.1 + 4.2B), `fdcFileRules`, `auraV2SseParser` (fragmentación, `\r\n\r\n`, duplicados, `seq` fuera de orden, eventos post-terminal, cierre incompleto), `auraV2Scripts` (autores/saneamiento/metadatos) y `AuraV2VoiceController`. |
| **TypeScript estricto** | `cd frontend && npx tsc --noEmit` | **`TSC_OK` (`0` errores)** |
| **Build de producción Vite** | `cd frontend && npm run build` | **Exitoso en `8.13 s`** (`index.css` `51.02 kB`, `index.js` `354.23 kB` / `107.85 kB` gzip) |
| **Regresión backend completa** | `pytest backend/tests -q` *(con loopback)* | **`139/139` aprobadas (`0` fallos)** en `13 s` |

## 5. Limitaciones y preparación para la siguiente fase
- **Prueba visual/acústica en vivo con Gemini real:** No se consumió Gemini en esta fase; la validación de extremo a extremo con un F-DC-125 real en navegador queda lista para ejecutarse con FastAPI en puerto `8001` (o `8000` reiniciado).
- **Sin micrófono ni sustentación:** La tarjeta de resumen conserva `analysisResult` y `completedDocId` listos para la **etapa de confirmación (Etapa 4)** y posterior **Fase 5** (sustentación secuencial de 3 preguntas principales e interrupción controlada) sin solicitar permisos de micrófono todavía.
