# TutoIA V2 — Informe de Implementación Fase 5.3A: Escucha y Captura Oral Local

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `ef916eb`
- **Estado:** Implementado y verificado localmente (sin envío de audio, sin transcripción, sin evaluación, sin commit ni push).

## 1. Arquitectura implementada

- **Reglas VAD puras ([auraV2VadRules.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/rules/auraV2VadRules.ts), 74 líneas):**
  - Umbrales configurables (`speechRmsThreshold=0.022`, `minSpeechMs=900`, `pauseToleranceMs=1200`, `silenceTimeoutMs=6000`, `maxDurationSeconds=180`, `minAudioBytes=1024`).
  - Tolerancia a pausas naturales `< pauseToleranceMs`; cierre por silencio sostenido **únicamente después de detectar voz** (`hasSpoken === true`).
- **Adaptador local V2 ([AuraV2MicRecorderAdapter.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/audio/AuraV2MicRecorderAdapter.ts), 287 líneas):**
  - Reutiliza `normalizeRecordedAudioForBackend` (`wavEncoder.ts`) y MediaRecorder + Web Audio API (`AnalyserNode`) sin modificar `InteractiveMicRecorderAdapter.ts` de V1.
  - Diferencia `denied` (`NotAllowedError`), `unavailable` (`NotFoundError`), `unsupported`, `empty` (audio vacío o sin voz) y `processing`, liberando `MediaStream`, `AudioContext`, `MediaRecorder` y `requestAnimationFrame` en `cancel()` / `dispose()`.
- **Hook independiente ([useAuraV2OralCapture.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2OralCapture.ts), 184 líneas):**
  - Aislado de `useAuraV2Experience.ts`; exige consentimiento y control manual del estudiante, bloquea inicio mientras AURA está hablando (`isAuraSpeaking`), administra telemetría de esfera (`source: "microphone"`), temporizador, pausa/silencio automático, grabación local (`URL.createObjectURL` revocado inmediatamente al repetir/descartar/desmontar) y limpieza determinista.
- **UI y estados ([auraV2.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/models/auraV2.ts), [auraV2StateMachine.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/states/auraV2StateMachine.ts), [AuraV2CapturePanel.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/components/features/v2/AuraV2CapturePanel.tsx), [AuraV2DefenseStage.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/components/features/v2/AuraV2DefenseStage.tsx), [AuraV2Page.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/pages/AuraV2Page.tsx)):**
  - Nuevos estados: `DEFENSE_LISTENING` (`escuchando`), `DEFENSE_PROCESSING_AUDIO` (`analizando`) y `DEFENSE_ANSWER_CAPTURED` (`bienvenida`), con reproductor `<audio>` local, finalizar, cancelar, repetir grabación y descartar.
- **Corrección fallback TTS ante `422`/`429`:**
  - [AuraV2VoiceController.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/audio/AuraV2VoiceController.ts) y [useAuraV2DefenseSession.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2DefenseSession.ts) evitan degradar a Web Speech API ante `404`, `409`, `422` y `429`.

## 2. Verificación ejecutada

- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **157 passed (100%)**.
- `npm run test:v2`: **APROBADO** (7/7 bloques), incluyendo reglas VAD, micrófono simulado (`NotAllowedError`, captura válida con telemetría RMS y limpieza, audio vacío/silencio) y rechazo de Web Speech ante `404/409/422/429`.
- `npx tsc --noEmit`: **APROBADO** (0 errores).
- `npm run build`: **APROBADO**.

## 3. Alcance y notas

- Sin envío de audio al backend, sin transcripción, sin evaluación, sin Gemini real, sin nuevas dependencias y sin cambios en V0/V1. Sin commit ni push.
