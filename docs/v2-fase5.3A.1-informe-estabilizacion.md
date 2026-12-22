# TutoIA V2 — Informe de Estabilización Fase 5.3A.1

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `20f4c68`
- **Estado:** Implementado y verificado localmente (sin commit ni push).

## 1. Correcciones aplicadas

1. **Estado `DEFENSE_REQUESTING_PERMISSION` y bloqueo de inicios concurrentes:**
   - [auraV2.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/models/auraV2.ts) y [auraV2StateMachine.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/states/auraV2StateMachine.ts) añaden `DEFENSE_REQUESTING_PERMISSION` y `DEFENSE_CAPTURE_REQUESTING`.
   - [AuraV2MicRecorderAdapter.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/audio/AuraV2MicRecorderAdapter.ts) usa `startAttemptId` e `isRequesting` para bloquear inicios concurrentes y detener de inmediato cualquier `MediaStream` tardío si `cancel()` o `dispose()` ocurrió mientras `getUserMedia` estaba pendiente.
   - [useAuraV2OralCapture.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2OralCapture.ts) y [AuraV2CapturePanel.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/components/features/v2/AuraV2CapturePanel.tsx) muestran el estado de solicitud de permiso y bloquean controles incompatibles.
2. **Revalidación de estado y voz de AURA tras `getUserMedia`:**
   - `shouldContinue` en [AuraV2MicRecorderAdapter.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/audio/AuraV2MicRecorderAdapter.ts) revalida justo al resolver `getUserMedia` que el componente siga montado, en etapa válida (`canCaptureStage()`) y sin voz activa de AURA (`!isAuraSpeaking()`); si no, libera el stream al instante sin iniciar `MediaRecorder`.
3. **Limpieza ante errores, desconexión y callbacks obsoletos:**
   - `recordingToken` aísla `ondataavailable`, `onstop`, `onerror`, `track.onended` y `requestAnimationFrame` de grabaciones anteriores.
   - Errores en `MediaRecorder`, `AudioContext` o desconexión física (`track.onended`) limpian streams/nodos y reportan error controlado (`unavailable`).
4. **Conservación de respuesta grabada al repetir pregunta:**
   - [useAuraV2Experience.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2Experience.ts) usa `cancelActiveCapture()` (en lugar de `resetCapture()`) al repetir pregunta y `DEFENSE_QUESTION_SPEECH_ENDED` con `hasCapturedAnswer` restaura `DEFENSE_ANSWER_CAPTURED`. La grabación solo se elimina al pulsar **Descartar**, **Repetir grabación** o abandonar la sesión.

## 2. Verificación ejecutada

- `npm run test:v2`: **APROBADO** (7/7 bloques), incluyendo `DEFENSE_REQUESTING_PERMISSION`, bloqueo de inicios concurrentes, limpieza de stream tardío, `shouldContinue() === false` post-`getUserMedia`, desconexión `track.onended` y conservación de respuesta al repetir pregunta.
- `npx tsc --noEmit`: **APROBADO** (0 errores).
- `npm run build`: **APROBADO**.

Sin cambios en backend, transcripción, Gemini ni dependencias nuevas. Sin commit ni push.
