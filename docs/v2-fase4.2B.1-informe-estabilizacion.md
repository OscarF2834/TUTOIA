# TutoIA V2 — Informe de Estabilización de Fase 4.2B.1

> **Rama:** `feat/tutoia-v2` (base `b940ff1`)  
> **Backend y V0/V1:** Sin modificaciones (`0` archivos tocados en `backend/` ni en V0/V1)  
> **Dependencias nuevas / Gemini real:** `0` paquetes añadidos · `0` llamadas reales a Gemini  
> **Estado Git:** Cambios locales sin commit ni push (en espera de aprobación)

## 1. Correcciones aplicadas (6 hallazgos de auditoría)

1. **Procesamiento inmediato del evento terminal SSE (`auraV2ApiClient.ts`):**
   - El ciclo `while (!parser.hasReceivedTerminal())` corta la lectura **tan pronto** recibe `analysis_completed` o `analysis_error`, sin esperar el cierre HTTP remoto, y ejecuta `reader.cancel().catch(() => {})` + `reader.releaseLock()` en `finally`.
2. **Validación estricta de protocolo e integridad (`auraV2ApiClient.ts`, `auraV2SseParser.ts`):**
   - Verifica `Content-Type: text/event-stream`; de lo contrario lanza `ApiHttpError(502, "SSE_INVALID_CONTENT_TYPE")`.
   - Bloquea cambios de `analysis_id` dentro de un mismo stream (`expectedAnalysisId`).
   - Exige UUIDs válidos en `data.document_id` y `data.project_id` al recibir `analysis_completed`.
3. **Separación de estados de carga y error de metadatos (`useAuraV2Analysis.ts`, `AuraV2AnalysisSummary.tsx`):**
   - Nuevo estado explícito `metadataStatus: "idle" | "loading" | "ready" | "error"`.
   - Muestra *"Recuperando información del proyecto…"* mientras `GET /api/v1/fdc/{document_id}` está pendiente.
   - `metadataAbortRef` dedicado cancela el `GET` al abandonar la etapa, cancelar o desmontar.
   - Si el `GET` falla, permite reintentar **únicamente la lectura `GET`** (`retryMetadata`) sin re-subir el archivo ni repetir Gemini.
   - Solo muestra *"Listo para confirmar inicio"* cuando `metadataStatus === "ready" && result !== null`.
4. **Control de audio y `Repetir` (`useAuraV2Experience.ts`, `AuraV2Page.tsx`):**
   - `handleClearFile` detiene completamente el audio/síntesis pendientes (`stopSpeech()`) antes de limpiar el documento.
   - `Repetir` queda deshabilitado durante `ANALYZING_DOCUMENT`.
   - Desde `DOCUMENT_SUMMARY`, `Repetir` reutiliza `buildCompletedSpeechRequest(analysis.analysisResult)` para reproducir el resumen contextual con título y autores reales (o respaldo genérico si faltan).
5. **Parámetros reales en fallback y paridad de validación (`AuraV2VoiceController.ts`, `auraV2Scripts.ts`):**
   - `AuraV2VoiceController` ahora pasa `params` a `getAuraV2FallbackText(scriptId, params)`.
   - Se sincronizaron las expresiones regulares y longitudes de título (`4..180`) y nombres (`2..120`, sin dígitos ni símbolos) con `backend/app/domain/strategies/aura_v2_script_policy.py`.
6. **Limpieza de jerga técnica en interfaz (`AuraV2Page.tsx`, `AuraV2AnalysisSummary.tsx`, `auraV2Scripts.ts`):**
   - Se eliminaron menciones visibles a *SSE*, *backend*, *motor de IA*, *servidor* y *próximas fases*, evitando estados duplicados en pantalla.

## 2. Archivos modificados y conteo de líneas

| Archivo | Líneas | Rol |
| :--- | :---: | :--- |
| `frontend/src/domain/rules/auraV2Scripts.ts` | 149 | Regex espejo backend, `sanitizeStudentNamesForV2Speech` y etiquetas naturales. |
| `frontend/src/infrastructure/api/auraV2SseParser.ts` | 136 | Validación de `analysis_id` consistente y UUIDs en `analysis_completed`. |
| `frontend/src/infrastructure/api/auraV2ApiClient.ts` | 108 | Validación `Content-Type` y salida inmediata al recibir evento terminal. |
| `frontend/src/infrastructure/audio/AuraV2VoiceController.ts` | 194 | Propagación de `params` reales a `getAuraV2FallbackText`. |
| `frontend/src/presentation/components/features/v2/AuraV2AnalysisSummary.tsx` | 151 | Estados separados de carga/error de metadatos y UI natural sin jerga técnica. |
| `frontend/src/presentation/hooks/useAuraV2Analysis.ts` | 210 | `metadataStatus`, `metadataAbortRef` y helper `buildCompletedSpeechRequest`. |
| `frontend/src/presentation/hooks/useAuraV2Experience.ts` | 252 *(+2 sobre 250)* | Detención de audio al cargar otro documento y replay contextual del resumen. |
| `frontend/src/presentation/pages/AuraV2Page.tsx` | 98 | Deshabilita `Repetir` durante análisis y limpia subtítulos técnicos. |
| `frontend/tests/run_v2_tests.mjs` | — | Nuevas pruebas de regresión de auditoría. |

## 3. Resultados reales de pruebas

| Verificación | Comando | Resultado |
| :--- | :--- | :--- |
| **Pruebas unitarias V2 frontend** | `cd frontend && npm run test:v2` | **`PASS`**: `auraV2StateMachine`, `fdcFileRules`, `auraV2SseParser` (incluye rechazo de `analysis_id` inconsistente, UUID inválido, `Content-Type` inválido y **terminal SSE con conexión HTTP aún abierta** verificando `reader.cancel()`), `auraV2Scripts` (dígitos/URLs/HTML rechazados) y `AuraV2VoiceController` (fallback recibe `params` reales de título y autores). |
| **TypeScript estricto** | `cd frontend && npx tsc --noEmit` | **`TSC_OK` (`0` errores)** |
| **Build de producción Vite** | `cd frontend && npm run build` | **Exitoso en `9.63 s`** (`index.css` `50.98 kB`, `index.js` `355.93 kB` / `108.34 kB` gzip) |
| **Regresión backend completa** | `pytest backend/tests -q` *(con loopback)* | **`139/139` aprobadas (`0` fallos)** en `12 s` |

## 4. Limitaciones pendientes
- `frontend/src/presentation/hooks/useAuraV2Experience.ts` quedó en `252` líneas (`+2` respecto al objetivo ideal de `250`, muy por debajo del tope duro de `350`); puede reducirse en una refactorización menor al añadir la Etapa 4.
- La validación acústica y visual completa en navegador con Gemini real y un documento F-DC-125 real permanece pendiente de ejecución manual fuera de pruebas automatizadas.
