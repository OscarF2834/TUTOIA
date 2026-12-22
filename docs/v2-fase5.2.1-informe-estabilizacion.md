# TutoIA V2 — Informe de Estabilización Fase 5.2.1

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `4e026ae`
- **Estado:** Implementado y verificado localmente (sin commit, sin push y sin avanzar a Fase 5.3).

## 1. Correcciones aplicadas

1. **Sin transición automática a `DEFENSE_READY_TO_LISTEN` ante audio `failed`/`blocked`:**
   - [auraV2StateMachine.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/states/auraV2StateMachine.ts) añade `DEFENSE_QUESTION_AUDIO_UNAVAILABLE` (mantiene `DEFENSE_ACTIVE` con aviso) y `DEFENSE_CONTINUE_READING` (transición explícita del estudiante a `DEFENSE_READY_TO_LISTEN`).
   - [useAuraV2DefenseSession.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2DefenseSession.ts) y [AuraV2DefenseStage.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/components/features/v2/AuraV2DefenseStage.tsx) muestran recuperación clara con **«Escuchar pregunta»** y **«Continuar leyendo»**.
2. **Web Speech API únicamente ante indisponibilidad de voz (nunca ante `404`/`409`):**
   - [AuraV2VoiceController.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/audio/AuraV2VoiceController.ts) relanza `ApiHttpError` con estado `404` o `409` en `playSessionSpeech` sin activar `speechSynthesis`.
   - [useAuraV2DefenseSession.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2DefenseSession.ts) transiciona a `DEFENSE_ERROR` con mensaje claro para `404`/`409`.
3. **Bloqueo de ambos botones Repetir y protección de `DEFENSE_ERROR`:**
   - `isVoiceBusy` / `voiceBusyRef` en [useAuraV2DefenseSession.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2DefenseSession.ts) bloquean tanto «Repetir pregunta» en [AuraV2DefenseStage.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/components/features/v2/AuraV2DefenseStage.tsx) como el botón `Repetir` de `AuraV2ControlDock` en [AuraV2Page.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/pages/AuraV2Page.tsx) durante toda la solicitud HTTP y reproducción.
   - `handleReplay` en [useAuraV2Experience.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2Experience.ts) retorna inmediatamente en `DEFENSE_ERROR` (evitando caer en `REQUEST_FDC_125`).
4. **Endurecimiento del TTS de sesión en backend:**
   - [synthesize_v2_session_speech.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/synthesize_v2_session_speech.py) rechaza sesiones `COMPLETED` (y `PREPARING`) con `409 Conflict` y rechaza preguntas normalizadas > 900 caracteres con `422` (`InvalidV2ScriptParamsError`) en lugar de truncar silenciosamente.

## 2. Verificación ejecutada

- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **157 passed (100%)** (incluye rechazo `409` en `COMPLETED` y `422` en pregunta > 900 caracteres).
- `npm run test:v2`: **APROBADO** (6/6 bloques, incluyendo ausencia de fallback Web Speech en `404`/`409`, retención en `DEFENSE_ACTIVE` ante audio `blocked`, avance explícito con «Continuar leyendo», bloqueo de Repetir en vuelo y protección de `DEFENSE_ERROR`).
- `npx tsc --noEmit`: **APROBADO** (0 errores).
- `npm run build`: **APROBADO** (Vite production build sin errores).

Sin cambios en V0/V1, sin Gemini real, sin nuevas dependencias, sin commit ni push.
