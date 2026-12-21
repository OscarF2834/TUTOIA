# TutoIA V2 — Informe de Entrega de Fase 2: Base Backend V2 y TTS Conversacional

> **Proyecto:** TutoIA — Plataforma de sustentación académica inteligente (UTS · 2026)  
> **Fase ejecutada:** Fase 2 — Base Backend V2 y TTS Conversacional  
> **Rama de trabajo:** `dev` (sin merge realizado, cambios aislados en árbol de trabajo)  
> **Frontend modificado:** Ninguno (`0` archivos tocados en `frontend/`)  
> **Nuevas dependencias instaladas:** Ninguna (`0` paquetes añadidos)

---

## 1. Resumen de implementación

Se actualizó el diagnóstico arquitectónico de Fase 1 (`docs/v2-fase1-diagnostico-arquitectonico.md`) con las ocho correcciones obligatorias aprobadas y se implementó la base backend aislada de **TutoIA V2** centrada en síntesis de voz conversacional segura:

- Se diseñó un **catálogo cerrado de 10 guiones autorizados** (`V2ScriptId`) en la capa de dominio, con validación estricta de parámetros dinámicos (`project_title`, `student_names`), rechazo de parámetros no declarados, bloqueo de enlaces/etiquetas/caracteres de control y tope de longitud total.
- Se implementó `SynthesizeV2SpeechUseCase` reutilizando `normalize_speech_text` y `SpeechTtsPort`, verificando cuota por cliente, límites de longitud normalizada y techo de bytes de audio, sin almacenar datos académicos sensibles ni retener buffers de audio en cachés de servidor.
- Se implementaron salvaguardas de infraestructura en `v2_tts_safety_adapters.py`:
  - `TimedTtsAdapter`: decorador `SpeechTtsPort` con `BoundedSemaphore` y `ThreadPoolExecutor` de tamaño fijo + cierre explícito (`close()`), evitando fugas de hilos y garantizando corte por timeout (`504`).
  - `SlidingWindowRateLimiter`: limitador de ventana deslizante en memoria con `OrderedDict` acotado por LRU (`max_tracked_clients=256`), impidiendo crecimiento ilimitado de RAM y respondiendo `429` con cabecera `Retry-After` ante ráfagas abusivas.
- Se cableó en `Container` (mediante `v2_container_wiring.py`) una cadena TTS exclusiva para V2 que fija **`EdgeTtsAdapter` con voz colombiana `es-CO-SalomeNeural`** como proveedor primario y mantiene `FallbackTtsAdapter` hacia `GeminiTtsAdapter` (solo si ya existe `GEMINI_API_KEY`, sin costo adicional) más indicación de respaldo local `browser_speech_synthesis` ante fallo total, **sin modificar en absoluto** `Container.tts_adapter` ni la configuración de voz de V0 o V1.
- Se expuso `AuraV2Facade` y el router independiente `POST /api/v2/aura/speech` registrado en `app_factory.py`.

---

## 2. Archivos creados y modificados

Todos los archivos creados y modificados cumplen estrictamente el límite máximo de **`≤ 250` líneas** de `docs/reglas/01-arquitectura-y-srp.md`:

### 2.1 Archivos creados
| Archivo | Capa | Líneas | Propósito |
| :--- | :--- | :---: | :--- |
| `backend/app/domain/exceptions/aura_v2_exceptions.py` | Domain | 32 | Excepciones semánticas V2 (`UnsupportedV2ScriptError`, `InvalidV2ScriptParamsError`, `V2SpeechRateLimitExceededError`, `V2SpeechTimeoutError`). |
| `backend/app/domain/ports/aura_v2_ports.py` | Domain | 9 | Puerto `V2RateLimiterPort` para desacoplar protección contra abuso. |
| `backend/app/domain/strategies/aura_v2_script_policy.py` | Domain | 213 | Catálogo cerrado `V2ScriptId`, estrategias de renderizado y validación estricta de parámetros dinámicos. |
| `backend/app/application/dto/aura_v2_dtos.py` | Application | 24 | `SynthesizeV2SpeechCommand` y `SynthesizeV2SpeechResult`. |
| `backend/app/application/use_cases/synthesize_v2_speech.py` | Application | 67 | `SynthesizeV2SpeechUseCase` con normalización fonética, cuota y validación de tamaño de audio. |
| `backend/app/application/facades/aura_v2_facade.py` | Application | 17 | `AuraV2Facade` como punto único de entrada a casos de uso V2. |
| `backend/app/infrastructure/adapters/v2_tts_safety_adapters.py` | Infrastructure | 146 | `TimedTtsAdapter` (timeout + concurrencia acotada + `close()`) y `SlidingWindowRateLimiter` (LRU acotado). |
| `backend/app/core/v2_container_wiring.py` | Core / DI | 84 | Construcción aislada de la cadena TTS V2 (`es-CO-SalomeNeural` primario), limitador de tasa y `AuraV2Facade`. |
| `backend/app/presentation/api/v2/__init__.py` | Presentation | 1 | Inicializador de paquete API V2. |
| `backend/app/presentation/api/v2/schemas/__init__.py` | Presentation | 1 | Inicializador de esquemas HTTP V2. |
| `backend/app/presentation/api/v2/schemas/aura_v2_http_schemas.py` | Presentation | 38 | `V2SpeechSynthesizeRequestSchema` (`extra="forbid"`, cotas de diccionario y longitud). |
| `backend/app/presentation/api/v2/routers/__init__.py` | Presentation | 1 | Inicializador de routers V2. |
| `backend/app/presentation/api/v2/routers/aura_v2_router.py` | Presentation | 80 | Router independiente `POST /api/v2/aura/speech` con clave de cliente anonimizada y `Cache-Control: no-store`. |
| `backend/tests/unit/test_aura_v2_speech.py` | Tests (Unit) | 208 | 13 pruebas unitarias de catálogo, validaciones, normalización, rate-limit LRU, timeout y aislamiento DI. |
| `backend/tests/integration/test_aura_v2_router.py` | Tests (Integration) | 226 | 4 pruebas integrales multi-escenario sobre `/api/v2/aura/speech` y regresión en caliente de V0/V1. |
| `docs/v2-fase2-informe-implementacion.md` | Docs | — | Este informe técnico de entrega de Fase 2. |

### 2.2 Archivos modificados
| Archivo | Líneas finales | Resumen del cambio |
| :--- | :---: | :--- |
| `docs/v2-fase1-diagnostico-arquitectonico.md` | 247 | Incorporación de las 8 decisiones vinculantes aprobadas (SSE obligatorio en Fase 4, 3 preguntas exclusivas en V2, modelo secuencial con interrupción controlada, liberación de recursos y validación empírica). |
| `backend/app/core/settings.py` | 118 | Adición de parámetros operativos exclusivos de V2 (`V2_TTS_TIMEOUT_SECONDS`, `V2_TTS_MAX_CONCURRENCY`, `V2_SPEECH_RATE_LIMIT_*`). |
| `backend/app/core/container.py` | 246 | Inyección opcional de `v2_tts_adapter`/`v2_rate_limiter`, método `aura_v2_facade()` y compactación limpia de formato para bajar de 328 a 246 líneas (`≤ 250`). |
| `backend/app/presentation/api/dependencies.py` | 58 | Adición de `get_aura_v2_facade()`. |
| `backend/app/presentation/error_handlers.py` | 87 | Registro de códigos HTTP V2 (`422`, `429` + cabecera `Retry-After`, `504`). |
| `backend/app/presentation/app_factory.py` | 23 | Inclusión de `aura_v2_router` bajo el prefijo `/api/v2`. |

---

## 3. Justificación de cada modificación

1. **`docs/v2-fase1-diagnostico-arquitectonico.md`:** Requerido explícitamente en la Sección 1 de la orden de aprobación para dejar asentadas las reglas vinculantes antes de las fases siguientes.
2. **`backend/app/core/settings.py`:** Permite parametrizar por entorno el timeout de síntesis V2 (`10.0 s`), concurrencia máxima (`4`) y cuota anti-abuso (`20 req / 60 s`) sin tocar ninguna variable de V0 (`app/config.py`) ni de V1 (`TTS_PROVIDER`, `GEMINI_TTS_VOICE`, `EDGE_TTS_VOICE`).
3. **`backend/app/core/container.py`:** Conecta `AuraV2Facade` al contenedor central existente manteniendo instancias separadas entre `self.tts_adapter` (V1) y `self.v2_tts_adapter` (V2). Además, se redujo su extensión de 328 a 246 líneas delegando el cableado V2 a `v2_container_wiring.py`, corrigiendo el exceso previo sobre el umbral de 250 líneas sin alterar ninguna firma ni atributo público o estático de V1.
4. **`backend/app/presentation/api/dependencies.py`:** Expone `get_aura_v2_facade` para FastAPI `Depends` sin abrir sesiones SQLAlchemy innecesarias en peticiones puras de voz.
5. **`backend/app/presentation/error_handlers.py`:** Mantiene la regla M1 (cero `try/except` HTTP manuales en routers) traduciendo `UnsupportedV2ScriptError`/`InvalidV2ScriptParamsError` a `422`, `V2SpeechRateLimitExceededError` a `429` (con `Retry-After`) y `V2SpeechTimeoutError` a `504`.
6. **`backend/app/presentation/app_factory.py`:** Monta `/api/v2/aura/speech` junto a `/api/v1/*` sin tocar `backend/app/main.py`.

---

## 4. Patrones de diseño utilizados

- **Strategy + Registro Declarativo (`aura_v2_script_policy.py`):** `V2ScriptStrategy` (`StaticV2ScriptStrategy`, `MetadataCompletedV2ScriptStrategy`, `ReadyConfirmationV2ScriptStrategy`) indexadas en `_SCRIPT_STRATEGIES: dict[V2ScriptId, V2ScriptStrategy]`, evitando cascadas `if/elif` por tipo de guion (cumple `M3` y `02-patrones-refactoring-guru.md`).
- **Adapter y Decorator (`EdgeTtsAdapter`, `FallbackTtsAdapter`, `TimedTtsAdapter`, `SlidingWindowRateLimiter`):** Reutilización íntegra de los adaptadores TTS existentes detrás de `SpeechTtsPort`, añadiendo control temporal y concurrencia acotada por composición sin modificar `EdgeTtsAdapter` ni `GeminiTtsAdapter`.
- **Facade (`AuraV2Facade`):** Aísla la orquestación de casos de uso de V2 frente al router FastAPI, lista para incorporar los flujos SSE de Fase 4 y sustentación de 3 preguntas de Fase 5.
- **Dependency Inversion (DIP):** `SynthesizeV2SpeechUseCase` depende exclusivamente de abstracciones de `domain/` (`SpeechTtsPort`, `V2RateLimiterPort`, `normalize_speech_text` y `render_authorized_v2_script`).

---

## 5. Contrato del nuevo endpoint

### `POST /api/v2/aura/speech`

- **Propósito:** Sintetizar locuciones conversacionales autorizadas de AURA para TutoIA V2 usando `EdgeTtsAdapter` (`es-CO-SalomeNeural`) como proveedor primario.
- **Restricción:** No acepta texto arbitrario (`ConfigDict(extra="forbid")`). Solo procesa identificadores del catálogo `V2ScriptId`.

#### Solicitud (`application/json`)
```json
{
  "script_id": "ANALYSIS_COMPLETED_WITH_METADATA",
  "params": {
    "project_title": "Plataforma inteligente de sustentaciones UTS",
    "student_names": "Laura Gómez y Andrés Ruiz"
  }
}
```

#### Catálogo de `script_id` autorizados
| `script_id` | Etapa V2 | Parámetros permitidos |
| :--- | :---: | :--- |
| `WELCOME_INTRO` | Etapa 1 | Ninguno |
| `REQUEST_FDC_125` | Etapa 2 | Ninguno |
| `ANALYSIS_STARTED` | Etapa 3 | Ninguno |
| `ANALYSIS_REVIEWING_OBJECTIVES` | Etapa 3 | Ninguno |
| `ANALYSIS_REVIEWING_METHODOLOGY` | Etapa 3 | Ninguno |
| `ANALYSIS_COMPLETED_WITH_METADATA` | Etapa 3 | `project_title` (obligatorio, 4–180 chars), `student_names` (opcional, 2–120 chars, solo letras/espacios/comas) |
| `ANALYSIS_COMPLETED_GENERIC` | Etapa 3 | Ninguno |
| `ASK_READY_CONFIRMATION` | Etapa 4 | `student_names` (opcional, adapta singular/plural/neutral y anuncia 3 preguntas principales) |
| `DEFENSE_STARTING` | Etapa 5 | Ninguno |
| `INTERRUPT_ACKNOWLEDGED` | Etapa 5 | Ninguno |

#### Respuesta exitosa (`200 OK`)
- **Cuerpo:** Binario de audio (`audio/mpeg` desde Edge TTS o `audio/wav` si actúa el respaldo).
- **Cabeceras HTTP:**
  - `Cache-Control: no-store`
  - `X-Tutoia-Tts-Model: edge-tts:es-CO-SalomeNeural` (o identificador del modelo secundario en failover)
  - `X-Tutoia-V2-Script-Id: <V2ScriptId>`
  - `X-Tutoia-Tts-Fallback-Reason: network | timeout | quota | high_demand | provider_error` *(solo cuando actuó el respaldo)*
  - `Access-Control-Expose-Headers: X-Tutoia-Tts-Model, X-Tutoia-V2-Script-Id, X-Tutoia-Tts-Fallback-Reason`

#### Respuestas de error tipadas (`ErrorResponseSchema`)
| Código HTTP | `code` | Condición |
| :---: | :--- | :--- |
| `422` | *(validación Pydantic)* | Campos extra no permitidos (ej. `text`), `script_id` vacío, más de 4 parámetros o valor `> 220` caracteres. |
| `422` | `V2_UNSUPPORTED_SCRIPT` | `script_id` fuera del catálogo autorizado. |
| `422` | `V2_INVALID_SCRIPT_PARAMS` | Parámetros no permitidos para el guion, longitud fuera de rango, URLs, etiquetas HTML/control o números en nombres. |
| `429` | `V2_SPEECH_RATE_LIMIT_EXCEEDED` | Exceso de solicitudes por ventana deslizante (incluye cabecera HTTP `Retry-After`). |
| `502` | `AI_PROVIDER_UNAVAILABLE` | Error del proveedor primario de voz cuando no hay respaldo disponible o ambos fallan. |
| `504` | `V2_SPEECH_TIMEOUT` | Síntesis excede `V2_TTS_TIMEOUT_SECONDS` o saturación concurrente (`context.client_fallback = "browser_speech_synthesis"`). |

---

## 6. Resultados reales de las pruebas ejecutadas

### 6.1 Estado inicial (línea base antes de implementar)
Comando ejecutado: `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -v`
- **Total recolectadas:** `104` pruebas.
- **Aprobadas:** `103` pruebas.
- **Fallidas preexistentes:** `1` prueba:
  - `backend/tests/unit/test_speech_normalizer_and_tts.py::test_container_builds_tts_chain_for_gemini_and_edge_modes` (`AssertionError: assert 'Charon' == 'Aoede'`).
  - **Causa raíz verificada:** La prueba instancia `Settings(...)` sin pasar `GEMINI_TTS_VOICE`, por lo que `pydantic-settings` lee el archivo local `backend/.env` donde está configurado `GEMINI_TTS_VOICE=Charon`, mientras el test afirma el valor por defecto en código (`"Aoede"`). Conforme a la restricción *"No modificar la configuración de proveedores de voz de V0 o V1"*, no se alteró `backend/.env` ni el test de V1.

### 6.2 Estado posterior a la implementación de Fase 2
1. **Suite exclusiva de V2 (`pytest backend/tests/unit/test_aura_v2_speech.py backend/tests/integration/test_aura_v2_router.py -v`):**
   - **Resultado:** **`17 passed in 2.00s` (`0` fallos).**
   - Cobertura verificada: renderizado de los 10 guiones, adaptación singular/equipo/anónima, bloqueo de texto arbitrario y URLs/XSS sin filtrar datos sensibles en logs/contexto, normalización fonética (`F-DC-125`, `UTS`, `TutoIA`, `AURA`), ejecución real de `EdgeTtsAdapter` (`es-CO-SalomeNeural`) con mock de transporte `edge_tts`, failover a proveedor secundario, error `502`, timeout `504`, rate-limit `429` con `Retry-After` y acotamiento LRU en memoria.
2. **Regresión completa del backend (`pytest backend/tests -v`):**
   - **Total recolectadas:** `121` pruebas (`104` originales + `17` nuevas de V2).
   - **Aprobadas:** **`120` pruebas** (las `103` que pasaban en la línea base + las `17` nuevas de V2).
   - **Fallidas:** `1` (únicamente el mismo caso preexistente de `.env` `Charon != Aoede` registrado en la línea base).

---

## 7. Problemas detectados y soluciones aplicadas

1. **Archivo `backend/app/core/container.py` con 328 líneas en línea base:** Superaba el objetivo de `250` líneas de las reglas de ingeniería. *Solución:* Se extrajo el ensamblaje exclusivo de V2 a `backend/app/core/v2_container_wiring.py` (84 líneas) y se limpió el formato de `container.py` dejándolo en **246 líneas**, conservando intactas todas las firmas, atributos e inyecciones de V1.
2. **Ausencia de timeout duro en `EdgeTtsAdapter`:** Una caída silenciosa de red en el stream asíncrono podía retener hilos indefinidamente. *Solución:* Se creó `TimedTtsAdapter` con `BoundedSemaphore` liberado por el propio hilo trabajador y `future.result(timeout=...)`, impidiendo tanto bloqueos HTTP indefinidos como creación descontrolada de hilos en segundo plano.
3. **Sensibilidad a `backend/.env` local en prueba preexistente de V1:** Detectado en la corrida base (`GEMINI_TTS_VOICE=Charon`). En las pruebas nuevas de aislamiento V2 (`test_v2_container_wiring_pins_colombian_edge_tts_without_altering_v1_tts`) se parametrizó explícitamente `Settings` para que los tests de V2 sean deterministas con independencia del `.env` local.

---

## 8. Riesgos y limitaciones pendientes

1. **Validación empírica en vivo con red real:** En las pruebas automatizadas el transporte de `edge-tts` se simula de forma determinista. En la Fase 3/6 deberán registrarse mediciones reales de latencia (ms) y memoria (MB) contra el servicio Edge TTS en el equipo objetivo (16 GB RAM, Intel Core Ultra).
2. **Limitador de tasa por proceso:** `SlidingWindowRateLimiter` opera en memoria por proceso Uvicorn (adecuado para despliegue local/monoproceso de TutoIA sin añadir Redis ni costos). Si en producción futura se escalara a múltiples workers, cada worker aplicará su propia cuota acotada.
3. **Dependencia del respaldo en navegador cuando no hay internet ni API key:** Si un entorno carece simultáneamente de acceso a Edge TTS y de `GEMINI_API_KEY`, el endpoint responde `502`/`504` con `client_fallback = "browser_speech_synthesis"`, cuya activación automática en cliente se conectará en la Fase 3 dentro de `AuraV2VoiceController`.

---

## 9. Confirmación del estado de V0 y V1

- **V0 (Legacy):** `backend/app/main.py`, `backend/app/config.py` y `backend/app/services/*` permanecen sin modificaciones. Se verificó mediante `TestClient` en `test_main_app_preserves_v0_and_v1_contracts_alongside_v2_route` el funcionamiento en caliente de `GET /api/health`, `GET /api/rubrica`, `POST /api/sesiones` y `POST /api/sesiones/{sid}/iniciar`.
- **V1 (Módulos 1, 2 y 3):** Ningún router, caso de uso, entidad, estrategia, esquema HTTP ni configuración de voz de `/api/v1/*` fue alterado. Todas las suites de integración de V1 (`test_fdc_router.py`, `test_defense_router.py`, `test_validation_router.py`, `test_alembic_migration.py`) continúan aprobando al 100 %.
- **Frontend y Git:** `0` archivos modificados en `frontend/`; no se ejecutó ningún `git merge` hacia `dev` ni `main`.

---

## 10. Recomendaciones para iniciar la Fase 3

1. **Conectar `TutoiaApiFacade.synthesizeV2Speech(scriptId, params, signal)`** consumiendo `POST /api/v2/aura/speech` con soporte de `AbortSignal` para cancelar peticiones en vuelo si el usuario pulsa *Continuar* o interrumpe a AURA.
2. **Activar fallback gratuito a `window.speechSynthesis` (`es-CO`)** en `AuraV2VoiceController` cuando `/api/v2/aura/speech` retorne `502` o `504` (`browser_speech_synthesis`), garantizando continuidad conversacional sin costo incluso sin conexión.
3. **Diseñar `AuraV2VoiceController.dispose()` y `AuraV2Sphere` con limpieza verificable:** liberar buffers decodificados, cancelar `requestAnimationFrame` y remover listeners de desbloqueo de audio al desmontar `#/v2` o cambiar de etapa.
4. **Documentar la adenda de alcance visual en `docs/reglas/04-diseno-frontend-academico.md`** antes de escribir estilos oscuros de `#/v2`, manteniendo intactos los átomos luminosos de V1.
