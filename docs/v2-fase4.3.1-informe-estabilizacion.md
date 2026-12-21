# TutoIA V2 — Informe de Estabilización Fase 4.3.1

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `a005920`
- **Estado:** Implementado y verificado localmente (sin commit, sin push y sin avanzar a Fase 5).

## 1. Hallazgos corregidos

1. **CRÍTICO — Bucle de bienvenida en `useAuraV2Experience.ts`:**
   - **Causa raíz:** `useAuraV2VoicePlayback()` devolvía un objeto nuevo en cada render y `playWelcome` dependía de `[voice]`, provocando que `useEffect(..., [playWelcome])` se reejecutara y disparara `WELCOME_INTRO` en bucle.
   - **Corrección:** Se desestructuraron los callbacks estables (`{ playScript, stopSpeech, markAudioUnavailable, toggleMute } = voice`). `playWelcome` ahora depende únicamente de `[playScript, markAudioUnavailable]`, `playContextScript` de `[playScript]` y `settleConfirmation` de `[stopSpeech]`. La bienvenida automática se ejecuta **una sola vez por montaje**.
2. **Endurecimiento de `classifyReadyConfirmation`:**
   - En [auraV2Confirmation.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/rules/auraV2Confirmation.ts):
     - Interrogativos (`?` / `¿`) se clasifican como `"ambiguous"`.
     - Negaciones, aplazamientos y `"casi"` (`"no"`, `"todavía"`, `"casi estoy listo"`, `"si me das dos minutos"`, `"quiero esperar antes de empezar"`) se clasifican como `"negative"` con prioridad absoluta.
     - Condicionales y dudas (`"si me"`, `"cuando"`, `"tal vez"`, `"creo que"`, etc.) se clasifican como `"ambiguous"`.
     - Solo frases afirmativas explícitas completas (`^...$`) confirman el inicio.
3. **Exclusión mutua estricta entre voz y micrófono:**
   - Se incorporó `isConfirmVoiceActive` (estado + `confirmVoiceActiveRef` + `confirmPromptRunIdRef`) en [useAuraV2Experience.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2Experience.ts).
   - El micrófono queda bloqueado durante **toda la síntesis y reproducción** de `ASK_READY_CONFIRMATION`, evitando solapamientos, callbacks obsoletos y escucha involuntaria.
   - El auto-inicio del micrófono solo ocurre si `outcome === "tts" || outcome === "browser"`.
4. **Transición a confirmación visual sin audio ni referencias obsoletas:**
   - [useAuraV2Analysis.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2Analysis.ts) ahora entrega `readyDoc` directamente en `onPlayScript(scriptId, params, isSummary, readyDoc)`.
   - Aunque el audio falle (`"failed"`) o esté bloqueado (`"blocked"`), con metadatos válidos la experiencia transiciona a `AWAITING_READY_CONFIRM` y mantiene operativos los botones **"Estoy listo"** y **"Necesito un momento"**.
5. **Diferenciación de errores de micrófono:**
   - [BrowserSpeechDictationAdapter.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/audio/BrowserSpeechDictationAdapter.ts) propaga opcionalmente `event.error` como segundo parámetro de `onError` (retrocompatible con V0/V1).
   - [auraV2.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/models/auraV2.ts) añade `"no-speech"` a `ReadyMicStatus`.
   - [useAuraV2Confirmation.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2Confirmation.ts) y [AuraV2ReadyStage.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/components/features/v2/AuraV2ReadyStage.tsx) diferencian `denied` (`not-allowed`/`service-not-allowed`), `no-speech` (silencio) y `error` genérico, manteniendo siempre activos los botones.
6. **Eliminación definitiva del duplicado `"Analizando tu proyecto"`:**
   - [AuraV2Page.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/pages/AuraV2Page.tsx) fija `statusLabelOverride="Analizando documento"` en `AuraV2Sphere` durante `isAnalyzing`, mientras `AuraV2AnalysisSummary` muestra el paso SSE específico (`progress?.label`).

## 2. Archivos creados y modificados (líneas)

| Archivo | Acción | Líneas |
| --- | --- | ---: |
| `frontend/src/domain/models/auraV2.ts` | Modificado | 127 |
| `frontend/src/domain/rules/auraV2Confirmation.ts` | Modificado | 95 |
| `frontend/src/infrastructure/audio/BrowserSpeechDictationAdapter.ts` | Modificado | 121 |
| `frontend/src/presentation/components/features/v2/AuraV2ReadyStage.tsx` | Modificado | 194 |
| `frontend/src/presentation/hooks/useAuraV2Analysis.ts` | Modificado | 220 |
| `frontend/src/presentation/hooks/useAuraV2Confirmation.ts` | Modificado | 125 |
| `frontend/src/presentation/hooks/useAuraV2DocumentSelection.ts` | Creado | 44 |
| `frontend/src/presentation/hooks/useAuraV2Experience.ts` | Modificado | 264 |
| `frontend/src/presentation/pages/AuraV2Page.tsx` | Modificado | 122 |
| `frontend/tests/run_v2_tests.mjs` | Modificado | — |
| `frontend/tests/run_v2_integration_tests.mjs` | Creado | — |

> **Nota arquitectónica:** `useAuraV2Experience.ts` quedó en 264 líneas tras extraer `useAuraV2DocumentSelection.ts` (se evitó compactación artificial para preservar legibilidad; como deuda menor puede extraerse un sub-hook `useAuraV2ConfirmationFlow` en una refactorización posterior si se desea bajar de 250).

## 3. Resultados de verificación

- `npm run test:v2`: **APROBADO** (6/6 bloques), incluyendo la nueva prueba de integración real en [run_v2_integration_tests.mjs](file:///c:/laragon/www/TUTOIA/frontend/tests/run_v2_integration_tests.mjs):
  - Bienvenida automática única (`["WELCOME_INTRO"]`) tras 10 rerenders consecutivos.
  - Transición a `AWAITING_READY_CONFIRM` sin audio (`failed`/`blocked`) y sin depender de refs obsoletos.
  - Exclusión mutua estricta: `handleStartConfirmMic()` bloqueado durante síntesis/reproducción de `ASK_READY_CONFIRMATION`; inicio únicamente al finalizar (`tts`).
  - Diferenciación real de `not-allowed` → `denied`, `no-speech` → `no-speech`, `network` → `error`, con botones operativos (`CONFIRM_READY` → `PREPARING_DEFENSE`).
  - Falsos positivos endurecidos (`"casi estoy listo"`, `"si me das dos minutos"`, `"quiero esperar antes de empezar"`, `"¿estamos listos?"`, `"tal vez sí"`, `"creo que sí"`).
- `npx tsc --noEmit`: **APROBADO** (0 errores).
- `npm run build`: **APROBADO** (`dist/assets/index-DiEQsS8P.js`, 6.23s).
- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **139 passed (100%)** en 15s.

## 4. Limitaciones y estado de Git

- No se realizaron pruebas con micrófono físico ni consumo real de Gemini.
- Rama actual: `feat/tutoia-v2` (sin commit ni push en esta fase). `main` y `dev` intactas.
