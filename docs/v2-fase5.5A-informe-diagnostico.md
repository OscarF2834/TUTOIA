# TutoIA V2 · Fase 5.5A · Informe de diagnóstico de rendimiento y experiencia conversacional

- **Rama auditada:** `feat/tutoia-v2` (HEAD `7280c64`, árbol limpio)
- **Modalidad:** Auditoría estática exclusivamente en **modo lectura**
- **Alcance:** Sin solicitudes reales a Gemini, sin modificación de código fuente, sin instalación de dependencias, sin refactorización, sin creación de ramas, sin `commit` ni `push`.
- **Privacidad:** Este informe **no** expone `GEMINI_API_KEY`, contenido de `.env`, respuestas privadas, transcripciones estudiantiles ni direcciones IP crudas.

---

## 1. Resumen ejecutivo

La implementación actual de TutoIA V2 (`feat/tutoia-v2`) cuenta con una arquitectura limpia y resiliente para ejecutar una sustentación oral de 3 preguntas principales (más hasta 1 contrapregunta por pregunta con la configuración por defecto), con **Edge TTS** (`es-CO-SalomeNeural`) como proveedor primario de voz y **Google Gemini** (`gemini-3.5-flash-lite` por defecto con cadenas de respaldo) para análisis FDC, planificación, transcripción STT y evaluación de turnos.

Sin embargo, el diagnóstico estático detecta **tres brechas principales de observabilidad y experiencia conversacional**:

1. **Tiempos perdidos en observabilidad:**
   - El adaptador STT (`GeminiTranscribeAdapter`) calcula `latency_ms`, pero `TranscribeV2AnswerUseCase` descarta `latency_ms` y `model_used` antes de responder al cliente.
   - El endpoint de guiones globales `POST /api/v2/aura/speech` no emite la cabecera `X-Tutoia-Tts-Latency-Ms` (a diferencia de los endpoints de sesión).
   - No existen marcas de tiempo en el frontend para captura, VAD, decodificación de audio ni inicio efectivo de reproducción.
2. **Fricción por compuertas manuales en cada turno:** cada respuesta exige múltiples acciones manuales secuenciales (autorizar/iniciar micrófono → hablar y finalizar o esperar **7.2 s** de silencio → pulsar «Transcribir respuesta» → revisar texto → pulsar «Enviar respuesta»).
3. **Ausencia de telemetría unificada de extremo a extremo:** hoy la latencia real percibida solo puede reconstruirse correlacionando manualmente DevTools (Network + consola), logs del backend y metadatos numéricos en SQLite.

---

## 2. Mapa de medición de latencia por etapa (estado actual)

| Etapa | Qué se mide hoy en código | Qué NO se mide / se pierde hoy | Fuente actual (archivo y símbolo) | Cómo medirlo en una prueba real (sin editar código) |
| --- | --- | --- | --- | --- |
| **1. Captura y detección de silencio (VAD)** | Solo `durationSeconds` redondeado a enteros (`Math.max(1, Math.round(...))`) en `AuraV2MicRecorderAdapter.handleStop`. | Permiso `getUserMedia`, instante de primera voz (`activeSpeechMs >= 900 ms`), inicio de cuenta regresiva de silencio (`pauseToleranceMs = 1200 ms`), disparo de auto-cierre (`silenceTimeoutMs = 6000 ms`), tipo de cierre (manual vs. VAD) y tiempo de `normalizeRecordedAudioForBackend`. | `frontend/src/domain/rules/auraV2VadRules.ts` (`DEFAULT_AURA_V2_VAD_CONFIG`), `frontend/src/infrastructure/audio/AuraV2MicRecorderAdapter.ts`, `frontend/src/infrastructure/audio/wavEncoder.ts` | Cronómetro externo + observación de UI («Escuchando…» → «Voz detectada» → «Cierre automático por silencio en Ns…» → «Procesando audio grabado…» → vista de clip). Opcionalmente grabar en DevTools *Performance* el tramo de parada y procesamiento local. |
| **2. Transcripción STT** | `GeminiTranscribeAdapter.transcribe()` calcula `latency_ms` (`perf_counter`) y `model_used` dentro de `TranscriptionResult`. | `TranscribeV2AnswerUseCase.execute()` descarta `result.latency_ms` y `result.model_used`; no se devuelve cabecera ni campo JSON, no se persiste en BD y no se registra en `tutoia.audit` (solo se loguea en caso de fallo/failover). | `backend/app/infrastructure/adapters/gemini_transcribe_adapter.py`, `backend/app/application/use_cases/transcribe_v2_answer.py`, `backend/app/presentation/api/v2/routers/aura_v2_session_router.py` (`POST /sessions/{id}/transcriptions`) | **DevTools → Network → Timing** sobre `POST /api/v2/aura/sessions/{id}/transcriptions`: *Total*, *Request Sent* (upload del blob) y *Waiting for Server Response (TTFB)* ≈ tiempo de validación + STT Gemini + red. Revisar logs `tutoia.ai.resilience` si ocurrió failover. |
| **3. Evaluación de turno** | `GeminiDefenseDialogAdapter.evaluate_turn()` mide `latency_ms`; se guarda en `defense_turns.latency_ms`, se publica en `DefenseTurnEvaluatedEvent` (`tutoia.audit`: `"Turno evaluado \| ... \| latency_ms=%d"`) y se retorna en `evaluated_turn.latency_ms`. | `auraV2TurnApiClient.ts` no mapea `latency_ms` en el cliente. No se desglosa tiempo de lock/DB/heartbeat frente al tiempo neto de inferencia Gemini. | `backend/app/infrastructure/adapters/gemini_defense_dialog_adapter.py`, `backend/app/application/use_cases/v2_turn_evaluation_helpers.py`, `backend/app/application/observers/event_bus.py`, `backend/app/presentation/api/v2/schemas/aura_v2_turn_http_schemas.py` | Cruzar: (a) **TTFB** de `POST /api/v2/aura/sessions/{id}/turns` en DevTools → Network; (b) `latency_ms` en log `tutoia.audit` (`Turno evaluado`); (c) consulta SQLite de solo lectura a `defense_turns.latency_ms` (ver sección 3.4). |
| **4. Síntesis TTS** | En `/sessions/{id}/speech` y `/sessions/{id}/results/speech`: `SynthesizeV2SessionSpeechUseCase` calcula `latency_ms` y `aura_v2_session_router.py` expone `X-Tutoia-Tts-Latency-Ms`, `X-Tutoia-Tts-Model` y `X-Tutoia-Tts-Fallback-Reason`. | En `/api/v2/aura/speech` (guiones como `WELCOME_INTRO` y `DEFENSE_STARTING`), `SynthesizeV2SpeechUseCase` calcula `latency_ms`, pero `aura_v2_router.py` **no** incluye `X-Tutoia-Tts-Latency-Ms` en la respuesta HTTP. | `backend/app/application/use_cases/synthesize_v2_session_speech.py`, `backend/app/presentation/api/v2/routers/aura_v2_session_router.py`, `backend/app/presentation/api/v2/routers/aura_v2_router.py` | **DevTools → Network** sobre cada `POST .../speech`: leer cabeceras `X-Tutoia-Tts-Latency-Ms`, `X-Tutoia-Tts-Model` y `X-Tutoia-Tts-Fallback-Reason`, además de *TTFB* y *Content Download*. |
| **5. Inicio efectivo de reproducción** | Ninguna marca de tiempo persistida ni registrada en consola. | No se mide el intervalo entre: recepción del `Blob`, `audioCtx.decodeAudioData()`, `callbacks.onPlaybackStart()` y `source.start(now)` (o `utterance.onstart` en respaldo Web Speech). En `playDecodedBlob`, `onPlaybackStart` se invoca justo **antes** de `source.start(now)`; en `playBrowserSpeech`, se invoca **antes** de `speechSynthesis.speak()` sin esperar `onstart`. | `frontend/src/infrastructure/audio/AuraV2VoiceController.ts`, `frontend/src/infrastructure/audio/auraV2PlaybackEngine.ts` | Medir diferencia entre fin de descarga en DevTools → Network y percepción auditiva real del primer fonema (o marca visual de transición a «hablando»), registrando si hubo aviso `[AURA V2 TTS] Respaldo Web Speech activado`. |

### Parámetros de captura/VAD vigentes (`auraV2VadRules.ts`)

- `speechRmsThreshold`: `0.022`
- `minSpeechMs`: `900 ms` (voz continua mínima para habilitar detección de silencio)
- `pauseToleranceMs`: `1200 ms` (tolerancia a pausas naturales)
- `silenceTimeoutMs`: `6000 ms` (cuenta regresiva tras la tolerancia)
- **Tiempo total de silencio hasta auto-cierre:** `1200 + 6000 = 7200 ms` (`7.2 s`)
- `maxDurationSeconds`: `180 s` (`3 min`)
- `minAudioBytes`: `1024 bytes`
- Tamaño de chunk de `MediaRecorder`: `250 ms` (`recorder.start(250)`)
- Normalización de contenedor (`wavEncoder.ts`): `audio/webm`, `audio/ogg`, `audio/wav` y `audio/mp3` pasan **sin recodificar**; otros (p. ej. `audio/mp4` en Safari/iOS) se decodifican y recodifican a WAV PCM16 mono en el cliente.

---

## 3. Procedimiento para acompañar una única sustentación real

Este protocolo está diseñado para ejecutarse **una sola vez**, iniciado manualmente por el usuario, sin activar llamadas adicionales a Gemini ni exponer datos privados.

### 3.1 Preparación previa (antes de iniciar la sesión)

1. Verificar que el backend y el frontend están levantados normalmente por el usuario.
2. Abrir la aplicación V2 en el navegador y abrir **DevTools**:
   - Pestaña **Network**: activar **Preserve log** y filtrar por `/api/v2/aura`.
   - Pestaña **Console**: activar **Preserve log** (solo observar advertencias `[AURA V2 TTS]` y errores HTTP; no pegar transcripciones).
3. En la consola donde corre el backend, verificar que estén visibles los logs de `tutoia.audit`, `tutoia.ai.resilience`, `tutoia.ai.v2.planner` y advertencias de adaptadores TTS/STT.
4. **Regla estricta de privacidad durante la captura:**
   - **No** exportar HAR completo sin redactar (puede contener audio en cuerpo multipart y `transcript_text`).
   - **No** copiar cuerpos JSON de `POST /transcriptions` ni `POST /turns` en notas compartidas.
   - **No** capturar `backend/.env` ni cabeceras con credenciales.
   - Identificar la sesión únicamente por un alias local (ej. `S-REAL-01`) o los primeros 8 caracteres del UUID.

### 3.2 Diferenciación: tiempos del sistema vs. tiempos de interacción manual

| # | Evento / Paso | Tipo | Origen exacto |
| --- | --- | --- | --- |
| 0 | Carga de pantalla y precarga de `WELCOME_INTRO` | **Sistema (en paralelo)** | `AuraV2VoiceController.preloadWelcomeOnce()` → `POST /api/v2/aura/speech` |
| 1 | Ingreso de F-DC-125 y pulsación para analizar | **Manual** + **Sistema (SSE)** | Usuario sube PDF/DOCX → `POST /api/v2/aura/fdc/upload-stream` |
| 2 | Revisión del resumen / confirmación para iniciar sustentación | **Manual** | Usuario confirma inicio |
| 3 | Locución `DEFENSE_STARTING` + creación de sesión (`POST /sessions`) y polling opcional cada `250 ms` (máx. 20 intentos) | **Sistema (en paralelo)** | `useAuraV2DefenseSession.startDefense()` |
| 4 | Síntesis y reproducción de pregunta activa (`POST /sessions/{id}/speech`) | **Sistema (automático)** | `narrateActiveQuestion()` tras finalizar intro o turno anterior |
| 5 | Lectura/reacción y clic en «Autorizar micrófono y responder» / «Responder por voz» | **Manual** | `AuraV2CapturePanel.tsx` |
| 6 | Otorgamiento de permiso de micrófono (primera vez) | **Manual (SO/navegador)** | `getUserMedia` en `AuraV2MicRecorderAdapter` |
| 7 | Exposición oral del estudiante | **Manual (contenido)** | Grabación local (`MediaRecorder`, chunks de `250 ms`) |
| 8 | Cierre de grabación: clic en «Finalizar grabación» **o** espera de `7.2 s` de silencio VAD | **Manual** o **Sistema (VAD)** | `finishCapture()` vs. `evaluateVadTick()` |
| 9 | Empaquetado / normalización local del blob | **Sistema (local cliente)** | `normalizeRecordedAudioForBackend()` |
| 10 | Revisión opcional del clip y clic en «Transcribir respuesta» | **Manual** | `AuraV2TranscriptPanel.tsx` (sin auto-transcripción) |
| 11 | Subida de audio y STT (`POST /sessions/{id}/transcriptions`) | **Sistema (red + Gemini)** | `TranscribeV2AnswerUseCase` |
| 12 | Revisión de transcripción y clic en «Enviar respuesta» | **Manual** | `AuraV2TranscriptPanel.tsx` (sin auto-envío) |
| 13 | Evaluación de turno (`POST /sessions/{id}/turns`) | **Sistema (Gemini + DB)** | `SubmitV2DefenseTurnUseCase` |
| 14 | Avance automático y TTS de siguiente pregunta/contrapregunta | **Sistema (automático)** | `handleTurnConfirmed()` → `advanceSession()` |
| 15 | Al completar: `GET /results` + `POST /results/speech` (una sola vez) | **Sistema (automático)** | `useAuraV2DefenseResults.ts` |

*(Repetir pasos 4–14 por cada turno; entre 3 y 6 turnos en una sesión normal).*

### 3.3 Plantilla de registro anonimizado (para completar durante la sesión)

> No incluir transcripciones, nombres de estudiantes ni contenido del documento.

```markdown
- Alias sesión: S-REAL-01
- Fecha / hora local: ____-__-__ __:__
- Navegador / SO: ______________________
- Formato audio capturado (webm/ogg/wav): __________
- Silencio automático activo al iniciar: Sí / No
- Resultado F-DC-125 SSE: HTTP ___ | Duración total: ___ s
- Creación de sesión (`POST /sessions`): HTTP ___ | Total: ___ ms | Polls `GET /sessions`: ___ | `planning_model_used`: __________ | `ai_fallback_used`: Sí/No

| Turno | Tipo (P/C) | Inicio manual → Fin rec (s) | Cierre (Manual/VAD) | Tamaño blob (KB) | Tiempo espera clic «Transcribir» (s) | STT HTTP / Total (ms) | Espera clic «Enviar» (s) | Eval HTTP / Total (ms) | Eval DB `latency_ms` | TTS HTTP / `X-Tutoia-Tts-Latency-Ms` / Modelo / Fallback | Audio percibido (OK/Bloq/WebSpeech) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Q1 | P | | | | | | | | | | |
| Q1-C | C (si aplica) | | | | | | | | | | |
| Q2 | P | | | | | | | | | | |
| Q2-C | C (si aplica) | | | | | | | | | | |
| Q3 | P | | | | | | | | | | |
| Q3-C | C (si aplica) | | | | | | | | | | |
| Cierre | — | — | — | — | — | — | — | `GET /results`: ___ ms | — | | |

- Advertencias en consola (solo códigos/etiquetas, sin texto privado): ________________
- Errores HTTP / reintentos observados: ________________
```

### 3.4 Verificación posterior en SQLite (solo metadatos, solo lectura)

Después de completar la sustentación, puede consultarse la base SQLite en modo **solo lectura** sin leer `student_transcript`, `turn_feedback`, `planned_questions` ni `final_summary`:

```sql
-- Metadatos de la última sesión V2 (sin texto privado)
SELECT
  substr(id, 1, 8) AS session_prefix,
  state,
  experience_version,
  jury_profile,
  max_follow_ups_per_question,
  planning_model_used,
  ai_fallback_used,
  created_at,
  completed_at
FROM defense_sessions
WHERE experience_version = 'v2'
ORDER BY created_at DESC
LIMIT 1;

-- Latencias y modelos por turno de esa sesión (sin transcripción ni feedback)
SELECT
  turn_number,
  question_index,
  is_follow_up,
  input_mode,
  needs_follow_up,
  latency_ms,
  evaluation_model_used,
  ai_fallback_used,
  created_at
FROM defense_turns
WHERE session_id = '<SESSION_UUID>'
ORDER BY turn_number ASC;
```

---

## 4. Cuellos de botella identificados (análisis estático)

1. **Espera VAD por defecto elevada (`7.2 s`):** si el estudiante no pulsa «Finalizar grabación», el flujo espera `1.2 s` de tolerancia + `6.0 s` de silencio sostenido antes de detener `MediaRecorder`. Esto aumenta notablemente la latencia percibida entre turnos.
2. **Doble compuerta manual tras cada grabación:** después de grabar, el usuario debe pulsar manualmente «Transcribir respuesta» y luego «Enviar respuesta». Aunque protege contra gastos involuntarios y permite verificar texto, agrega dos pausas humanas por turno (6–12 acciones extra por sesión).
3. **STT sin streaming y con upload completo:** `POST /sessions/{id}/transcriptions` sube el blob completo (sin compresión adicional cuando el navegador cae en WAV PCM16 como en Safari/iOS, donde el archivo puede ser ~10× mayor que WebM/Opus) antes de invocar `generate_content` multimodal en Gemini.
4. **Síntesis TTS bloqueante hasta completar todo el buffer:** `EdgeTtsAdapter._synthesize_async()` concatena todos los chunks MP3 antes de responder; luego el frontend descarga el blob completo y ejecuta `audioCtx.decodeAudioData()` antes de llamar a `source.start(now)`. No hay streaming progresivo de audio.
5. **Reintentos y failover síncronos en Gemini:** con `GEMINI_MAX_RETRIES=1`, `GEMINI_RETRY_BASE_DELAY_SECONDS=1.5` y `GEMINI_TIMEOUT_SECONDS=45` más 2 modelos de respaldo (`gemini-3.8-flash,gemini-2.5-flash`), un fallo transitorio o saturación puede multiplicar la latencia de STT o evaluación antes de fallar o responder.
   - Nota: en `SubmitV2DefenseTurnUseCase`, la reserva `EVALUATING_TURN` tiene `V2_TURN_EVALUATION_TTL_SECONDS = 45.0` renovada por heartbeat daemon cada `min(10, ttl/3) = 10 s`, y el cliente espera hasta `TURN_TIMEOUT_MS = 120_000 ms` (`120 s`).
6. **Bloqueo secuencial de `introPromise` en `startDefense()`:** aunque `POST /sessions` y `DEFENSE_STARTING` arrancan en paralelo, la primera pregunta no se narra hasta que **ambos** terminen (`await introPromise`), sumando la duración completa del guion de introducción antes del TTS de `SESSION_Q1`.
7. **Falta de caché por sesión en TTS de preguntas:** si el usuario pulsa «Repetir pregunta», el frontend vuelve a invocar `POST /sessions/{id}/speech`, re-sintetizando el mismo texto en Edge TTS (y consumiendo cuota del rate limiter de `20 req / 60 s`).

---

## 5. Consumo estimado por sustentación real

Valores calculados según la configuración por defecto en `backend/app/core/settings.py` y `backend/app/core/v2_container_wiring.py`:

| Operación | Proveedor / Modelo por defecto | Llamadas en sesión mínima (3 turnos, 0 contrapreguntas) | Llamadas en sesión máxima (6 turnos, 3 contrapreguntas) | Costo API Gemini |
| --- | --- | --- | --- | --- |
| Ingesta y análisis F-DC-125 | Gemini (`gemini-3.5-flash-lite` → respaldo `gemini-3.8-flash`) | 1 | 1 | Sí (1 llamada, si no está ya analizado) |
| Planificación de 3 preguntas | Gemini (`gemini-3.5-flash-lite` → `3.8-flash`, `2.5-flash`) | 1 | 1 | Sí |
| Transcripción STT | Gemini multimodal (`gemini-3.5-flash-lite` → `3.8-flash`, `2.5-flash`) | 3 | 6 | Sí (1 por grabación transcrita) |
| Evaluación académica de turno | Gemini structured output (`gemini-3.5-flash-lite` → `3.8-flash`, `2.5-flash`) | 3 | 6 | Sí (1 por turno enviado) |
| Síntesis TTS (`WELCOME_INTRO`, `DEFENSE_STARTING`, `SESSION_Q1..Q3`, `SESSION_CLOSING`) | Edge TTS (`es-CO-SalomeNeural`) | 6 (1 precarga + 1 intro + 3 preguntas + 1 cierre) | 9 (+3 contrapreguntas) | **0** (`V2_ENABLE_GEMINI_TTS_FALLBACK=False`) |
| **Total Gemini (excl. ingesta FDC)** | — | **7 llamadas** | **13 llamadas** | Acotado (sin TTS pago) |
| **Total Gemini (incl. ingesta FDC)** | — | **8 llamadas** | **14 llamadas** | Acotado (sin TTS pago) |

> **Nota sobre reintentos:** ante errores transitorios o de formato, `GEMINI_MAX_RETRIES=1` permite hasta 2 intentos en el primer modelo antes de pasar a la cadena de respaldo. En el peor escenario de saturación en una sesión de 6 turnos, cada reintento de STT o re-grabación añade 1 llamada adicional a Gemini.

### Límites y cuotas de protección vigentes

- `V2_TTS_TIMEOUT_SECONDS`: `10.0 s` (`V2_EDGE_CONNECT_TIMEOUT_SECONDS`: `5 s`)
- `V2_TTS_MAX_CONCURRENCY`: `4` operaciones simultáneas
- `V2_SPEECH_RATE_LIMIT_REQUESTS`: `20` solicitudes por ventana de `60 s` (compartido por el limitador en memoria para TTS y STT en `v2_session_wiring.py`, usando clave `stt:{client_key}` para STT)
- `V2_ENABLE_GEMINI_TTS_FALLBACK`: `False` (cero gasto inesperado en Gemini TTS)
- `DEFENSE_MAX_AUDIO_MB`: `20 MB`
- `FDC_MAX_UPLOAD_MB`: `20 MB`
- `DEFENSE_MIN_WORDS`: `4` palabras mínimas para evaluar un turno

---

## 6. Errores, códigos HTTP y rutas de contingencia

| Etapa | Escenario / Error | Código HTTP | Comportamiento actual en frontend |
| --- | --- | --- | --- |
| STT | Audio vacío o ininteligible | `422` | Mensaje de error; grabación local sigue disponible para escuchar/reintentar |
| STT | Formato no soportado / audio > 20 MB | `415` / `413` | Mensaje claro; permite volver a grabar |
| STT | Sesión o pregunta ya no activa | `404` / `409` | Aviso de pregunta inactiva |
| STT | Rate limit excedido | `429` | «Espera unos segundos antes de volver a transcribir» |
| STT | Gemini no configurado / no disponible | `503` / `502` | Mantiene grabación para reintentar |
| Turno | Transcripción < 4 palabras | `422` | Estado `rejected`; pide grabar una respuesta más completa |
| Turno | Conflicto de estado / turno concurrente | `409` | Reconciliación automática: `GET /sessions/{id}` + reintento idempotente con la misma `Idempotency-Key` |
| Turno | Fallo de evaluación Gemini / timeout cliente (`120 s`) | `502` / abort | **Sin fallback heurístico de notas**; muestra «Reintentar envío» conservando la clave idempotente |
| TTS sesión | Timeout (`10 s`) / Edge no disponible | `504` / `502` | Degradación controlada a Web Speech API del navegador (excepto ante `404/409/422/429`, donde no degrada) |
| TTS sesión | Autoplay bloqueado por navegador | Local | Muestra aviso con botones «Escuchar pregunta» y «Continuar leyendo» |
| Planificación | Fallo de Gemini al crear sesión | `201` (con fallback) | `FallbackV2SessionPlannerAdapter` cae a `HeuristicV2DefensePlannerAdapter` (`heuristic-v2-local`, `ai_fallback_used=true`) |

### Hallazgo menor de privacidad / higiene de logs

- En `aura_v2_router.py`, `_anonymize_client_key()` aplica `SHA-256` con salt efímero antes de pasar la clave al limitador de tasa.
- En `aura_v2_session_router.py`, `_extract_client_key()` usa la IP cruda (`X-Forwarded-For` o `request.client.host`) en memoria del rate limiter. Aunque no se persiste en BD ni se imprime en logs de auditoría, conviene unificar el hashing entre ambos routers en una fase futura.
- Los adaptadores `gemini_transcribe_adapter.py`, `edge_tts_adapter.py` y `v2_defense_planner_adapter.py` registran `exc` literal en `logger.warning(...)`. En producción conviene asegurarse de que las excepciones del SDK no incluyan fragmentos sensibles del payload o cabeceras.

---

## 7. Cantidad de interacciones (por sesión real)

### Interacciones manuales del usuario (sin reintentos ni bloqueos de autoplay)

| Momento | Sesión mínima (3 turnos) | Sesión máxima (6 turnos) |
| --- | --- | --- |
| Carga F-DC-125 + confirmación de inicio | 2 | 2 |
| Por turno: iniciar voz + (finalizar manual) + transcribir + enviar | 9 – 12 (3–4/turno) | 18 – 24 (3–4/turno) |
| **Total de clics / acciones principales** | **11 – 14** | **20 – 26** |

### Solicitudes HTTP de red al backend (camino feliz, sin reintentos ni repeticiones)

- `POST /api/v2/aura/speech` (`WELCOME_INTRO` precarga + `DEFENSE_STARTING`): **2**
- `POST /api/v2/aura/fdc/upload-stream`: **1**
- `POST /api/v2/aura/sessions`: **1** (+ `GET /sessions/{id}` si entra en polling `PREPARING`)
- `POST /api/v2/aura/sessions/{id}/speech`: **3 a 6** (preguntas y contrapreguntas)
- `POST /api/v2/aura/sessions/{id}/transcriptions`: **3 a 6**
- `POST /api/v2/aura/sessions/{id}/turns`: **3 a 6**
- `GET /api/v2/aura/sessions/{id}/results`: **1**
- `POST /api/v2/aura/sessions/{id}/results/speech`: **1**
- **Total HTTP backend V2:** **15 llamadas** (3 turnos) a **24 llamadas** (6 turnos)

---

## 8. Oportunidades de mejora priorizadas (para fases posteriores)

| Prioridad | Área | Mejora propuesta | Impacto esperado |
| --- | --- | --- | --- |
| **Alta** | Observabilidad | Exponer `X-Tutoia-Stt-Latency-Ms` y `X-Tutoia-Stt-Model` en `POST /sessions/{id}/transcriptions` y `X-Tutoia-Tts-Latency-Ms` en `POST /api/v2/aura/speech`; emitir log estructurado sin PII en `tutoia.audit` para STT y TTS. | Medición exacta y continua sin modificar la lógica de negocio. |
| **Alta** | Telemetría cliente | Registrar marcas `performance.now()` en memoria (sin enviar texto ni audio) para: `mic_granted`, `first_speech`, `vad_silence_start`, `capture_stop` (motivo: manual/vad), `normalize_done`, `tts_fetch_done`, `audio_decode_done`, `playback_start`. | Permite separar latencia real de red, CPU, proveedor IA y espera humana. |
| **Media** | Experiencia / Latencia VAD | Revisar y ajustar `silenceTimeoutMs` (actualmente `6000 ms`, `7.2 s` totales con tolerancia) tras observar los tiempos reales en la sustentación de Fase 5.5A. | Reduce tiempos muertos en el cierre automático de cada turno. |
| **Media** | Fricción conversacional | Evaluar un modo opcional «Auto-transcribir al finalizar grabación» (manteniendo revisión manual antes de «Enviar respuesta» y aviso de privacidad Gemini). | Elimina 1 clic y 1 pausa humana por turno sin perder control sobre la evaluación. |
| **Media** | Caché local de audio | Cachear en memoria del cliente (por `sessionId + promptKey`) el `Blob` ya sintetizado de la pregunta activa para que «Repetir pregunta» sea instantáneo y no vuelva a consumir Edge TTS ni rate limit. | Latencia ~0 ms al repetir pregunta y menor consumo de cuota. |
| **Baja** | Consistencia y privacidad | Reutilizar `_anonymize_client_key()` en `aura_v2_session_router.py` y sanitizar detalles de excepciones en `logger.warning` antes de producción. | Menor exposición de IPs crudas o trazas extensas. |
| **Baja** | Tamaño de audio en Safari/iOS | Evaluar muestreo a `16 kHz` al recodificar WAV PCM16 en `wavEncoder.ts` para reducir el peso de subida en navegadores sin WebM/Opus. | Subidas más rápidas y menor latencia STT en dispositivos Apple. |
| **Baja** | Reproducción | Esperar `utterance.onstart` en `playBrowserSpeech()` para que el indicador visual «hablando» coincida con el inicio real del sonido de respaldo. | Sincronización visual más precisa en fallback Web Speech. |

---

## 9. Conclusión y siguiente paso recomendado

El sistema actual está listo para ejecutar **una única sustentación real acompañada** siguiendo el protocolo de la sección 3, con bajo riesgo de consumo inesperado (7 a 13 llamadas a Gemini excluyendo ingesta FDC, y Edge TTS sin costo adicional por defecto). Una vez completada la tabla anonimizada de la sección 3.3 con los tiempos reales medidos, los datos permitirán decidir con evidencia si priorizar primero la instrumentación ligera de cabeceras/logs o el ajuste de UX (silencio VAD, auto-transcripción opcional y caché de repetición).
