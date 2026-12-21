# TutoIA V2 — Informe de Implementación Fase 4.3: Confirmación Conversacional

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `2ac79c2`
- **Estado:** Implementado y verificado localmente (pendiente de revisión y commit).
- **Alcance:** Exclusivamente frontend V2. Sin cambios en V0, V1, backend, dependencias ni consumo real de Gemini.

## 1. Implementación realizada

1. **Transición segura desde resumen documental (`AWAITING_READY_CONFIRM`):**
   - Al terminar la narración de `DOCUMENT_SUMMARY` y únicamente cuando `metadataStatus === "ready"` y la etapa actual sigue siendo `DOCUMENT_SUMMARY`, la máquina de estados transiciona a `AWAITING_READY_CONFIRM`.
   - No se inicia confirmación mientras los metadatos estén cargando o en error.
2. **Reutilización de `ASK_READY_CONFIRMATION` sin superposición de voces:**
   - `buildReadyConfirmationSpeechRequest(doc)` en [useAuraV2Analysis.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2Analysis.ts) reutiliza `formatAuthorsForV2Speech` para pasar nombres reales (singular, plural o respaldo genérico).
   - Antes de reproducir la pregunta de confirmación se detiene cualquier dictado activo; el micrófono solo se inicia **después** de que `ASK_READY_CONFIRMATION` termina de hablar.
3. **Confirmación verbal determinista (`BrowserSpeechDictationAdapter`, `es-CO`):**
   - [auraV2Confirmation.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/rules/auraV2Confirmation.ts) clasifica transcripciones en `"affirmative"`, `"negative"` o `"ambiguous"` mediante reglas deterministas en español (sin Gemini).
   - La negación tiene prioridad absoluta para evitar falsos positivos como `"no estoy listo"`, `"no estamos listos todavía"`, `"todavía no"` o `"necesito un momento"`.
   - `extractNewFinalUtterance` aísla exclusivamente el texto final recién añadido; las transcripciones interinas solo se muestran como eco visual.
4. **Controles accesibles y estados de micrófono:**
   - [AuraV2ReadyStage.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/components/features/v2/AuraV2ReadyStage.tsx) mantiene siempre visibles los botones **"Estoy listo"** y **"Necesito un momento"**, incluso con micrófono denegado, en pausa, con error o en navegadores incompatibles.
   - Se incluye el control **"Activar micrófono" / "Pausar micrófono"** cuando el navegador soporta `SpeechRecognition` / `webkitSpeechRecognition`.
5. **Sincronización visual y limpieza de recursos:**
   - `deriveVisualStateForStage` en [auraV2StateMachine.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/states/auraV2StateMachine.ts) mapea `AWAITING_READY_CONFIRM` a `"hablando"` durante la locución, `"escuchando"` únicamente cuando el dictado está activo y `"bienvenida"` en espera.
   - Al confirmar (`CONFIRM_READY`), pedir más tiempo (`REQUEST_MORE_TIME`), cargar otro documento, volver a la bienvenida o desmontar el componente, se cancelan audio y reconocimiento.
   - [useAuraV2Confirmation.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2Confirmation.ts) usa `runIdRef` y `activeRunRef` para ignorar callbacks obsoletos.
6. **Preparación hacia sustentación (`PREPARING_DEFENSE`):**
   - Al confirmar, transiciona a `PREPARING_DEFENSE` conservando `analysisResult` y `completedDocId`, sin crear sesiones de sustentación ni generar preguntas.
   - Si el estudiante solicita tiempo, permanece en `AWAITING_READY_CONFIRM` para confirmar más adelante.
7. **Corrección visual y refactorización modular:**
   - Se eliminó el texto duplicado `"Analizando tu proyecto"` en [AuraV2Page.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/pages/AuraV2Page.tsx) (`statusSubtitleOverride` ahora muestra `"Espera un momento, te avisaré al terminar"`).
   - Se extrajo [useAuraV2VoicePlayback.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2VoicePlayback.ts) para mantener [useAuraV2Experience.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2Experience.ts) por debajo de 250 líneas sin compactación artificial.

## 2. Archivos creados y modificados (conteo de líneas)

| Archivo | Acción | Líneas |
| --- | --- | ---: |
| `frontend/src/domain/rules/auraV2Confirmation.ts` | Creado | 80 |
| `frontend/src/domain/models/auraV2.ts` | Modificado | 126 |
| `frontend/src/domain/states/auraV2StateMachine.ts` | Modificado | 225 |
| `frontend/src/presentation/hooks/useAuraV2Confirmation.ts` | Creado | 119 |
| `frontend/src/presentation/hooks/useAuraV2VoicePlayback.ts` | Creado | 123 |
| `frontend/src/presentation/hooks/useAuraV2Analysis.ts` | Modificado | 219 |
| `frontend/src/presentation/hooks/useAuraV2Experience.ts` | Modificado | 247 |
| `frontend/src/presentation/components/features/v2/AuraV2ReadyStage.tsx` | Creado | 193 |
| `frontend/src/presentation/pages/AuraV2Page.tsx` | Modificado | 122 |
| `frontend/tests/run_v2_tests.mjs` | Modificado | 445 |

## 3. Resultados de pruebas y verificaciones

- `npm run test:v2`: **APROBADO** (5/5 bloques):
  - `auraV2StateMachine`: bienvenida + fase 4.1 + fase 4.2B SSE + fase 4.3 (`ENTER_READY_CONFIRM`, `CONFIRM_SPEECH_*`, `CONFIRM_LISTENING_*`, `REQUEST_MORE_TIME`, `CONFIRM_AMBIGUOUS`, `CONFIRM_READY`).
  - `fdcFileRules` reutilizadas.
  - `auraV2SseParser` + terminal en stream abierto + `auraV2Scripts`.
  - `auraV2Confirmation` (afirmativas, negativas con prioridad, ambiguas, `extractNewFinalUtterance`) + `ASK_READY_CONFIRMATION` singular/plural/genérico.
  - `AuraV2VoiceController`: dedup, autoplay, fallback, abort y `dispose()` idempotente.
- `npx tsc --noEmit`: **APROBADO** (0 errores).
- `npm run build`: **APROBADO** (Vite production build sin errores).
- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **139 passed (100%)** en 13s.

## 4. Limitaciones conocidas

- `BrowserSpeechDictationAdapter` depende de la implementación de `SpeechRecognition` / `webkitSpeechRecognition` del navegador (soportada principalmente en Chromium) y devuelve un mensaje genérico en `onError`, por lo que los errores no síncronos se muestran como `"error"` genérico permitiendo reintentar o usar los botones.
- No se realizó validación acústica con micrófono físico ni con Gemini real en esta fase.
- El flujo se detiene en `PREPARING_DEFENSE`; la creación de sesiones y generación de preguntas pertenecen a la Fase 5.

## 5. Estado de Git

- Rama actual: `feat/tutoia-v2` (sin commit ni push en esta fase).
- `main` y `dev` sin modificaciones.
- Sin cambios en V0, V1 ni backend.
