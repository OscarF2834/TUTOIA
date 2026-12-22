# TutoIA V2 — Informe de Implementación Fase 5.2: Inicio Real de Sustentación

- **Rama:** `feat/tutoia-v2`
- **Commit base:** `ac23dff`
- **Estado:** Implementado y verificado localmente (sin commit, sin push y sin turnos/evaluación).

## 1. Backend: TTS V2 autorizado por `session_id`

- **Caso de uso:** [synthesize_v2_session_speech.py](file:///c:/laragon/www/TUTOIA/backend/app/application/use_cases/synthesize_v2_session_speech.py) (98 líneas) valida cuota (`V2RateLimiterPort`), verifica existencia y propiedad `"v2"` de la sesión en BD (`404` ante sesiones V1 o inexistentes, `409` en `PREPARING`), lee la pregunta activa directamente desde BD (sin texto arbitrario del cliente), normaliza con `normalize_v2_speech_text`, sintetiza con el adaptador V2 existente (`edge-tts:es-CO-SalomeNeural`, `+5%`, `+0Hz`) y añade `client_fallback: browser_speech_synthesis` ante fallo (`502`).
- **Endpoint:** `POST /api/v2/aura/sessions/{session_id}/speech` en [aura_v2_session_router.py](file:///c:/laragon/www/TUTOIA/backend/app/presentation/api/v2/routers/aura_v2_session_router.py) (95 líneas), expuesto vía [aura_v2_session_facade.py](file:///c:/laragon/www/TUTOIA/backend/app/application/facades/aura_v2_session_facade.py) y [v2_container_wiring.py](file:///c:/laragon/www/TUTOIA/backend/app/core/v2_container_wiring.py).

## 2. Frontend: Flujo real `CONFIRM_READY` → Pregunta 1 de 3

- **Modelos y máquina de estados:** [auraV2.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/models/auraV2.ts) y [auraV2StateMachine.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/states/auraV2StateMachine.ts) incorporan `DEFENSE_ACTIVE`, `DEFENSE_READY_TO_LISTEN` y `DEFENSE_ERROR`.
- **Cliente API y voz:** [auraV2ApiPort.ts](file:///c:/laragon/www/TUTOIA/frontend/src/domain/ports/auraV2ApiPort.ts), [auraV2ApiClient.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/api/auraV2ApiClient.ts), [TutoiaApiFacade.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/api/TutoiaApiFacade.ts) (237 líneas), [AuraV2VoiceController.ts](file:///c:/laragon/www/TUTOIA/frontend/src/infrastructure/audio/AuraV2VoiceController.ts) (234 líneas) y [useAuraV2VoicePlayback.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2VoicePlayback.ts) añaden `createV2DefenseSession`, `getV2DefenseSession`, `synthesizeV2SessionSpeech` y `playSessionSpeech` con respaldo Web Speech API.
- **Orquestación idempotente sin solapamiento:** [useAuraV2DefenseSession.ts](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/hooks/useAuraV2DefenseSession.ts) (192 líneas) genera una `Idempotency-Key` estable por `documentId`, ejecuta `POST /api/v2/aura/sessions` mientras reproduce `DEFENSE_STARTING`, espera a que concluya la locución introductoria antes de narrar la primera `active_question` (cero solapamiento), soporta repetición, cancelación y reintentos sin duplicar sesiones, y al finalizar deja la interfaz en `DEFENSE_READY_TO_LISTEN` **sin activar aún el micrófono**.
- **Interfaz:** [AuraV2DefenseStage.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/components/features/v2/AuraV2DefenseStage.tsx) (174 líneas) y [AuraV2Page.tsx](file:///c:/laragon/www/TUTOIA/frontend/src/presentation/pages/AuraV2Page.tsx) (144 líneas) muestran el indicador **«Pregunta 1 de 3»**, sección documental, texto accesible, control de repetir/silenciar y recuperación ante errores.

## 3. Verificación ejecutada

- `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -q`: **156 passed (100%)** (incluye TTS V2 por `session_id`, aislamiento `404` sobre V1 e inexistentes, y cabecera de respaldo `502`).
- `npm run test:v2`: **APROBADO** (6/6 bloques), incluyendo transiciones de Fase 5.2, `playSessionSpeech` (TTS + fallback Web Speech) e integración completa de `CONFIRM_READY` → error → reintento con misma `Idempotency-Key` → Pregunta 1 → `DEFENSE_READY_TO_LISTEN` sin activar micrófono → replay sin duplicar sesión.
- `npx tsc --noEmit`: **APROBADO** (0 errores).
- `npm run build`: **APROBADO** (Vite production build sin errores).

## 4. Notas y alcance

- `useAuraV2Experience.ts` quedó en 307 líneas al conectar los 5 sub-hooks de V2 (se priorizó estabilidad sin compactación artificial; candidato a dividir en sub-orquestadores si crece en Fase 5.3).
- Sin cambios en V0/V1, sin nuevas dependencias, sin llamadas reales a Gemini, sin captura de turnos ni evaluación aún. Sin commit ni push.
