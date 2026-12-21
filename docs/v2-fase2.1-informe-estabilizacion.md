# TutoIA V2 — Fase 2.1: Informe de Auditoría, Estabilización y Cierre del Backend

> **Proyecto:** TutoIA — Plataforma de sustentación académica inteligente (UTS · 2026)  
> **Fase:** Fase 2.1 — Auditoría, estabilización de concurrencia/recursos y cierre del backend V2  
> **Frontend modificado:** Ninguno (`0` archivos tocados en `frontend/`)  
> **Operaciones Git destructivas o cambios de rama ejecutados:** Ninguna (respetando restricción expresa)

---

## 1. Estado real de Git

Se ejecutaron los cuatro comandos solicitados sobre el repositorio:

### 1.1 `git branch --show-current`
```text
dev
```

### 1.2 `git branch --list` (y verificación remota `git branch -a`)
```text
* dev
  main
  remotes/origin/HEAD -> origin/main
  remotes/origin/dev
  remotes/origin/main
```
**Observación crítica:** Actualmente **no existe ninguna rama local ni remota creada para V2** en el repositorio; únicamente existen `dev` y `main`. En la Fase 1 se partió de la rama activa en el entorno (`dev`), por lo que todos los archivos nuevos y modificados de V2 se encuentran **sin confirmar (*uncommitted*) en el árbol de trabajo sobre `HEAD` de `dev`** (ningún commit de `dev` ha sido alterado). Asimismo, `README.md` (modificado) y `docs/resumen-proyecto.md` (no rastreado) ya estaban presentes en el árbol de trabajo antes de iniciar la Fase 1.

### 1.3 `git status --short`
```text
 M README.md
 M backend/app/core/container.py
 M backend/app/core/settings.py
 M backend/app/infrastructure/adapters/edge_tts_adapter.py
 M backend/app/presentation/api/dependencies.py
 M backend/app/presentation/app_factory.py
 M backend/app/presentation/error_handlers.py
 M backend/tests/unit/test_speech_normalizer_and_tts.py
?? backend/app/application/dto/aura_v2_dtos.py
?? backend/app/application/facades/aura_v2_facade.py
?? backend/app/application/use_cases/synthesize_v2_speech.py
?? backend/app/core/v1_adapter_builders.py
?? backend/app/core/v2_container_wiring.py
?? backend/app/domain/exceptions/aura_v2_exceptions.py
?? backend/app/domain/ports/aura_v2_ports.py
?? backend/app/domain/strategies/aura_v2_script_policy.py
?? backend/app/infrastructure/adapters/v2_rate_limiter_adapter.py
?? backend/app/infrastructure/adapters/v2_tts_safety_adapters.py
?? backend/app/presentation/api/v2/
?? backend/tests/integration/test_aura_v2_router.py
?? backend/tests/unit/test_aura_v2_concurrency_and_policy.py
?? backend/tests/unit/test_aura_v2_speech.py
?? docs/resumen-proyecto.md
?? docs/v2-fase1-diagnostico-arquitectonico.md
?? docs/v2-fase2-informe-implementacion.md
?? docs/v2-fase2.1-informe-estabilizacion.md
```

### 1.4 `git diff --stat`
```text
 README.md                                          |  17 ++
 backend/app/core/container.py                      | 183 ++++++---------------
 backend/app/core/settings.py                       |   9 +
 .../infrastructure/adapters/edge_tts_adapter.py    | 164 ++++++++++++++----
 backend/app/presentation/api/dependencies.py       |   8 +
 backend/app/presentation/app_factory.py            |  20 ++-
 backend/app/presentation/error_handlers.py         |  19 +++
 .../tests/unit/test_speech_normalizer_and_tts.py   |  16 +-
 8 files changed, 269 insertions(+), 167 deletions(-)
```

### 1.5 Procedimiento seguro recomendado para trasladar el trabajo a una rama independiente V2
Dado que `dev` no tiene commits nuevos y todo el trabajo está en el árbol de trabajo:

- **Caso A — Crear la nueva rama independiente V2 desde el punto actual de `dev` (ej. `feat/tutoia-v2`):**
  1. Ejecutar `git switch -c feat/tutoia-v2` (traslada automáticamente todos los archivos modificados y no rastreados a la nueva rama sin usar `stash`, sin perder trabajo y dejando la referencia `dev` intacta en su último commit `origin/dev`).
  2. Agregar al *stage* únicamente los archivos de V2 (`git add backend/ docs/v2-*`) para no mezclar accidentalmente cambios previos ajenos (`README.md` o `docs/resumen-proyecto.md`, salvo que también se desee incluirlos) y confirmar en `feat/tutoia-v2`.
- **Caso B — Si existe una rama V2 remota aún no descargada localmente:**
  1. Ejecutar `git fetch origin` para verificar su nombre y ancestro común (`git merge-base dev origin/<rama-v2>`).
  2. Si apunta al mismo commit base que `dev`, basta con `git switch <rama-v2>`; si tiene commits divergentes que toquen alguno de los 7 archivos modificados de `backend/`, realizar primero un respaldo temporal en una rama local auxiliar (`git switch -c backup/v2-fase2-wip && git add backend/ docs/v2-* && git commit -m "..."`) y luego aplicar `git cherry-pick` sobre `<rama-v2>` resolviendo cualquier conflicto de forma controlada sin riesgo de pérdida.

*(Pendiente de tu autorización expresa antes de ejecutar cualquier comando de rama.)*

---

## 2. Hallazgos de auditoría clasificados por severidad

| ID | Severidad | Componente | Hallazgo confirmado |
| :---: | :---: | :--- | :--- |
| **H-01** | **ALTA** | `TimedTtsAdapter` + `EdgeTtsAdapter` | En Fase 2, `TimedTtsAdapter` ejecutaba `EdgeTtsAdapter.synthesize()` dentro de `ThreadPoolExecutor` y esperaba con `future.result(timeout=...)`. En Python, `future.cancel()` **no interrumpe un hilo ya iniciado**, y `edge_tts.Communicate` usa por defecto `receive_timeout=60` y `ClientTimeout(total=None)`. Un cuelgue de red dejaba la corrutina y el hilo vivos hasta 60 s reteniendo el cupo concurrente. |
| **H-02** | **ALTA** | `v2_container_wiring.py` | La sola presencia de `GEMINI_API_KEY` en `Settings` cableaba automáticamente `GeminiTtsAdapter` como respaldo secundario en V2, pudiendo generar consumo de cuota Gemini ante fallos de Edge TTS sin habilitación explícita. |
| **H-03** | **MEDIA** | `app_factory.py` / `Container` | `TimedTtsAdapter.close()` existía pero no estaba conectado al ciclo `lifespan` de apagado de FastAPI, dejando el `ThreadPoolExecutor` sin `shutdown` explícito al cerrar la aplicación. |
| **H-04** | **MEDIA** | `EdgeTtsAdapter._synthesize_async` | El acumulador `chunks: list[bytes]` validaba el tamaño total recién al terminar la descarga completa en `SynthesizeV2SpeechUseCase`, en lugar de abortar y liberar memoria (`chunks.clear()`) a mitad del stream si excedía `MAX_SYNTHESIZED_AUDIO_BYTES` (2 MB), ni garantizaba `await stream_gen.aclose()` explícito en `finally`. |
| **H-05** | **MEDIA** | `test_speech_normalizer_and_tts.py` (V1) | `test_container_builds_tts_chain_for_gemini_and_edge_modes` fallaba cuando se ejecutaba la suite completa porque `test_legacy_app_registration.py` importa `app.main` → `app.config`, que ejecuta `load_dotenv(BACKEND_DIR / ".env")` inyectando `GEMINI_TTS_VOICE=Charon` en `os.environ` además de la lectura de `.env` de `pydantic-settings`. |
| **H-06** | **BAJA** | `backend/app/core/container.py` | La reducción previa de 328 a 246 líneas se había logrado compactando llamadas con argumentos posicionales en constructores largos en lugar de separar responsabilidades cohesivas conforme a SRP. |

---

## 3. Correcciones realizadas

1. **Cancelación asíncrona cooperativa real y timeouts de socket (corrige H-01 y H-04):**
   - Se añadió `EdgeTtsAdapter.synthesize_async()` conservando intacto `EdgeTtsAdapter.synthesize()` para V1.
   - Se inyectan `connect_timeout` (`5 s`) y `receive_timeout` (`ceil(V2_TTS_TIMEOUT_SECONDS)`) en `edge_tts.Communicate` (verificando firma con `inspect.signature` para preservar compatibilidad total con dobles de prueba de V1).
   - El consumo del generador `communicate.stream()` corta inmediatamente a mitad de transmisión si supera `max_audio_bytes`, limpia `chunks.clear()` ante cualquier excepción o `CancelledError` y ejecuta `await stream_gen.aclose()` en `finally`, cerrando `aiohttp.ClientSession` y el WebSocket de inmediato.
   - Se rediseñó `TimedTtsAdapter`, `SynthesizeV2SpeechUseCase.execute_async()`, `AuraV2Facade.synthesize_speech_async()` y `aura_v2_router.py` para ejecutar adaptadores asíncronos directamente con `asyncio.wait_for(...)` sin bloquear el *event loop* (concesiones `_ConcurrencyLease` idempotentes sobre `threading.Condition`) y sin siquiera instanciar hilos de `ThreadPoolExecutor` cuando el proveedor es asíncrono (`_executor` perezoso solo para adaptadores síncronos bloqueantes).
2. **Política estricta de costo adicional cero (corrige H-02):**
   - Se agregó `V2_ENABLE_GEMINI_TTS_FALLBACK: bool = False` en `Settings`. Por defecto, `build_v2_tts_adapter` mantiene `secondary=None` aunque `GEMINI_API_KEY` exista.
   - Cuando Edge TTS falla (`502`) o vence el timeout (`504`), el backend responde inmediatamente con `context.client_fallback = "browser_speech_synthesis"` y la cabecera HTTP `X-Tutoia-Speech-Fallback: browser_speech_synthesis` para activar Web Speech API en el navegador.
   - Solo si un administrador activa explícitamente `V2_ENABLE_GEMINI_TTS_FALLBACK=True` y existe `GEMINI_API_KEY`, se habilita `GeminiTtsAdapter` protegido por `QuotaGuardedTtsAdapter` (`V2_GEMINI_TTS_MAX_FALLBACKS_PER_WINDOW=5`).
3. **Cierre determinista en `lifespan` de FastAPI (corrige H-03):**
   - Se implementó `Container.close()` → `close_v2_tts_resources()` y en `register_fdc_module()` (`app_factory.py`) se envolvió `app.router.lifespan_context` para ejecutar `resolved.close()` en el bloque `finally` de apagado de FastAPI sin modificar `backend/app/main.py`.
4. **Aislamiento determinista del test preexistente de V1 (corrige H-05):**
   - En `test_container_builds_tts_chain_for_gemini_and_edge_modes` se limpiaron mediante `monkeypatch.delenv(..., raising=False)` las variables TTS cargadas en `os.environ` y se pasó `_env_file=None` a `Settings(...)`, manteniendo intactas todas las aserciones originales, la lógica de V1 y el archivo `backend/.env`.
5. **Refactorización SRP limpia de `Container` y adaptadores V2 (corrige H-06):**
   - Se extrajeron los constructores de adaptadores V1 a `backend/app/core/v1_adapter_builders.py` (`180` líneas) y se separó `v2_rate_limiter_adapter.py` (`109` líneas) de `v2_tts_safety_adapters.py` (`211` líneas). `container.py` quedó en **`245` líneas** usando argumentos con nombre explícitos y legibles en todas las fachadas y casos de uso.

---

## 4. Archivos creados y modificados

Todos los módulos creados y refactorizados respetan el tope de **`≤ 250` líneas** sin compactación artificial:

### 4.1 Archivos creados en V2 (Fase 2 + Fase 2.1)
| Archivo | Líneas | Responsabilidad única (SRP) |
| :--- | :---: | :--- |
| `backend/app/domain/exceptions/aura_v2_exceptions.py` | 32 | Excepciones de dominio exclusivas de V2 (`422`, `429`, `504`). |
| `backend/app/domain/ports/aura_v2_ports.py` | 9 | Contrato `V2RateLimiterPort`. |
| `backend/app/domain/strategies/aura_v2_script_policy.py` | 213 | Catálogo cerrado `V2ScriptId` y estrategias de validación/renderizado. |
| `backend/app/application/dto/aura_v2_dtos.py` | 24 | DTOs `SynthesizeV2SpeechCommand` y `SynthesizeV2SpeechResult`. |
| `backend/app/application/use_cases/synthesize_v2_speech.py` | 109 | Caso de uso `SynthesizeV2SpeechUseCase` (síncrono y asíncrono cooperativo). |
| `backend/app/application/facades/aura_v2_facade.py` | 24 | Fachada `AuraV2Facade`. |
| `backend/app/infrastructure/adapters/v2_tts_safety_adapters.py` | 211 | `TimedTtsAdapter` con cancelación asíncrona cooperativa, cupos acotados y `close()`. |
| `backend/app/infrastructure/adapters/v2_rate_limiter_adapter.py` | 109 | `SlidingWindowRateLimiter` (LRU acotado) y `QuotaGuardedTtsAdapter` (control de cuota opt-in). |
| `backend/app/core/v1_adapter_builders.py` | 180 | Constructores cohesivos de adaptadores IA/Voz/Pipeline de V1 extraídos de `Container`. |
| `backend/app/core/v2_container_wiring.py` | 117 | Ensamblaje DI aislado de V2 (`es-CO-SalomeNeural` primario, Gemini deshabilitado por defecto) y cierre de recursos. |
| `backend/app/presentation/api/v2/schemas/aura_v2_http_schemas.py` | 38 | Esquema HTTP `V2SpeechSynthesizeRequestSchema` (`extra="forbid"`). |
| `backend/app/presentation/api/v2/routers/aura_v2_router.py` | 79 | Endpoint `POST /api/v2/aura/speech` asíncrono cooperativo. |
| `backend/app/presentation/api/v2/__init__.py` (+ `routers/__init__.py`, `schemas/__init__.py`) | 1 c/u | Inicializadores de paquete. |
| `backend/tests/unit/test_aura_v2_speech.py` | 199 | Pruebas unitarias de catálogo, seguridad de parámetros, normalización y aislamiento de Gemini por defecto. |
| `backend/tests/unit/test_aura_v2_concurrency_and_policy.py` | 217 | Pruebas unitarias de cancelación `CancelledError` + `aclose()`, desborde mid-stream, saturación concurrente, cuota opt-in y cierre `lifespan`. |
| `backend/tests/integration/test_aura_v2_router.py` | 226 | Pruebas de integración HTTP `/api/v2/aura/speech`, cabeceras `X-Tutoia-Speech-Fallback` y regresión en caliente de V0/V1. |

### 4.2 Archivos existentes modificados
| Archivo | Líneas | Cambio realizado |
| :--- | :---: | :--- |
| `backend/app/infrastructure/adapters/edge_tts_adapter.py` | 242 | Soporte `synthesize_async()`, `connect_timeout`/`receive_timeout`, corte mid-stream por `max_audio_bytes`, limpieza `chunks.clear()` y `await stream_gen.aclose()` (100 % retrocompatible con V1). |
| `backend/app/core/container.py` | 245 | Delegación SRP a `v1_adapter_builders.py` y `v2_container_wiring.py`, método `close()` y formato legible con argumentos nombrados. |
| `backend/app/core/settings.py` | 121 | Parámetros V2 incluyendo `V2_ENABLE_GEMINI_TTS_FALLBACK=False`, `V2_EDGE_CONNECT_TIMEOUT_SECONDS=5` y `V2_GEMINI_TTS_MAX_FALLBACKS_PER_WINDOW=5`. |
| `backend/app/presentation/app_factory.py` | 37 | Envoltura de `lifespan_context` para invocar `container.close()` al apagar FastAPI y registro de `/api/v2`. |
| `backend/app/presentation/api/dependencies.py` | 58 | Dependencia `get_aura_v2_facade()`. |
| `backend/app/presentation/error_handlers.py` | 91 | Mapeo `422`/`429`/`504`, cabecera `Retry-After` y cabecera `X-Tutoia-Speech-Fallback`. |
| `backend/tests/unit/test_speech_normalizer_and_tts.py` | 315 *(archivo V1 preexistente de 301 líneas)* | Aislamiento exclusivo de variables `os.environ` y `_env_file=None` en `test_container_builds_tts_chain_for_gemini_and_edge_modes`. |

---

## 5. Resultados completos de las pruebas

### 5.1 Pruebas automatizadas (simuladas / deterministas sin red)
Comando ejecutado: `.\backend\.venv\Scripts\python.exe -m pytest backend/tests -v`
- **Total recolectadas:** **`126` pruebas** (`104` originales de V0/V1 + `22` pruebas nuevas de V2).
- **Aprobadas:** **`126` (`100 %`)**.
- **Fallidas:** **`0`**.

Desglose de verificación simulada:
- **V0 y V1 (`104/104` aprobadas):** Ingesta FDC, cadena *Chain of Responsibility*, resiliencia Gemini, transcripción STT, sesiones de sustentación de 4 preguntas en V1, normalización fonética, cadena TTS V1 (`test_container_builds_tts_chain_for_gemini_and_edge_modes` ya determinista), exportación de actas PDF/DOCX, evaluación docente y concordancia.
- **V2 (`22/22` aprobadas):**
  - `test_aura_v2_speech.py` (`13` tests): 10 guiones autorizados, rechazo de texto arbitrario/URLs/HTML sin filtrar valores sensibles, normalización fonética, límite LRU del rate-limiter y verificación de que `GEMINI_API_KEY` **no** activa Gemini TTS en V2 por defecto.
  - `test_aura_v2_concurrency_and_policy.py` (`5` tests): cancelación asíncrona real (`CancelledError` + `aclose()` + liberación inmediata de cupo `in_flight_count == 0` + recuperación inmediata), aborto a mitad de stream por exceso de bytes, saturación concurrente (`5` peticiones sobre `max_concurrency=2` → `2` exitosas y `3` rechazadas limpiamente con recuperación posterior), control de cuota en modo opt-in explícito y cierre `is_closed == True` al salir del ciclo `lifespan` de `TestClient(app)`.
  - `test_aura_v2_router.py` (`4` tests integrales): contrato HTTP `200`/`422`/`429`/`502`/`504`, cabeceras `Cache-Control: no-store` y `X-Tutoia-Speech-Fallback: browser_speech_synthesis`, y ejecución funcional en caliente de endpoints Legacy V0 (`/api/health`, `/api/rubrica`, `/api/sesiones`, `/iniciar`).

---

## 6. Mediciones reales de rendimiento (Edge TTS en vivo vs. entorno sin red)

A diferencia de las pruebas unitarias simuladas de la sección anterior, se ejecutó un benchmark real (`httpx.AsyncClient` + `ASGITransport` contra `POST /api/v2/aura/speech` con `EdgeTtsAdapter` real hacia `speech.platform.bing.com:443`, voz `es-CO-SalomeNeural` y `GEMINI_API_KEY` presente pero `V2_ENABLE_GEMINI_TTS_FALLBACK=False`) sobre el equipo local Windows.

### 6.1 Solicitudes reales consecutivas con `es-CO-SalomeNeural` (con red activa)
| Orden | `script_id` | HTTP | Latencia real (ms) | Tamaño MP3 (bytes) | Modelo reportado |
| :---: | :--- | :---: | :---: | :---: | :--- |
| 1 | `INTERRUPT_ACKNOWLEDGED` *(arranque en frío TLS/DRM)* | `200` | `2590.7 ms` | `16,416 B` (16.0 KB) | `edge-tts:es-CO-SalomeNeural` |
| 2 | `WELCOME_INTRO` | `200` | `2345.8 ms` | `96,192 B` (93.9 KB) | `edge-tts:es-CO-SalomeNeural` |
| 3 | `REQUEST_FDC_125` | `200` | `2357.2 ms` | `76,176 B` (74.4 KB) | `edge-tts:es-CO-SalomeNeural` |
| 4 | `ANALYSIS_STARTED` | `200` | `1460.3 ms` | `43,344 B` (42.3 KB) | `edge-tts:es-CO-SalomeNeural` |
| 5 | `ANALYSIS_COMPLETED_WITH_METADATA` *(título + 2 estudiantes)* | `200` | `1981.4 ms` | `58,464 B` (57.1 KB) | `edge-tts:es-CO-SalomeNeural` |
| 6 | `ASK_READY_CONFIRMATION` *(equipo plural)* | `200` | `3551.2 ms` | `72,144 B` (70.5 KB) | `edge-tts:es-CO-SalomeNeural` |

### 6.2 Comportamiento real ante concurrencia y saturación (`max_concurrency = 4`)
- **4 solicitudes reales simultáneas** (`WELCOME_INTRO`, `ANALYSIS_STARTED`, `ANALYSIS_REVIEWING_OBJECTIVES`, `ANALYSIS_REVIEWING_METHODOLOGY`):
  - **Tiempo total de pared (wall-clock) para las 4 en paralelo:** **`1554.4 ms`**.
  - **Resultados individuales:** `4/4` con `200 OK` (`1078.1 ms` a `1551.8 ms`, audios de `37.0 KB` a `96.2 KB`), confirmando paralelismo asíncrono real sin bloqueo del *event loop*.
- **Ráfaga de 6 solicitudes reales simultáneas sobre límite `max_concurrency = 4`:**
  - **Tiempo total de pared:** **`1251.7 ms`**.
  - **Resultados:** `4` solicitudes completaron síntesis real con `200 OK` (`898.2 ms` a `1250.0 ms`), mientras las `2` solicitudes excedentes fueron rechazadas de forma controlada en **`251.7 ms` y `256.2 ms`** con `504 V2_SPEECH_TIMEOUT` (`reason: concurrency_saturation` + `X-Tutoia-Speech-Fallback: browser_speech_synthesis`), evitando encolamiento indefinido.

### 6.3 Recuperación real ante fallo del proveedor y bloqueo de red
1. **Fallo inducido en caliente con red activa** (voz inválida → `edge_tts.exceptions.NoAudioReceived`):
   - Respuesta inmediata: `502 AI_PROVIDER_UNAVAILABLE` con cabecera `X-Tutoia-Speech-Fallback: browser_speech_synthesis` (y **cero** llamadas a Gemini TTS).
   - Solicitud real inmediatamente posterior (`INTERRUPT_ACKNOWLEDGED` con `es-CO-SalomeNeural`): **`200 OK` en `807.0 ms` (`16,416 bytes`)**.
2. **Prueba real sin red (ejecutada dentro del sandbox sin acceso DNS/HTTPS):**
   - `aiohttp` detectó `ClientConnectorDNSError` (`Cannot connect to host speech.platform.bing.com:443`) y devolvió `502 AI_PROVIDER_UNAVAILABLE` en `13.4 ms – 31.3 ms` (tras el primer chequeo DNS de `1650.1 ms`), sin colgar hilos ni activar Gemini TTS.

### 6.4 Consumo real de RAM e hilos activos (17 peticiones reales ejecutadas)
| Métrica medida | Antes de iniciar | Pico durante carga concurrente | Después de `container.close()` y GC | Tras cierre del event loop |
| :--- | :---: | :---: | :---: | :---: |
| **RAM proceso Windows (Working Set / Win32 PSAPI)** | `105.86 MB` | `130.72 MB` *(+24.86 MB)* | `130.72 MB` | `126.54 MB` |
| **Heap Python (`tracemalloc`)** | `9.74 KB` | `8,584.57 KB` *(8.38 MB)* | `6,614.81 KB` *(módulos importados SSL/aiohttp/ORM)* | — |
| **Hilos activos (`threading.active_count()`)** | **`1`** | `10` – `12` *(pool DNS por defecto de `asyncio`/`getaddrinfo`)* | `12` *(mientras el loop sigue abierto)* | **`1`** (`0` hilos fugados) |

> **Nota técnica sobre hilos:** Gracias a la ruta asíncrona nativa `synthesize_async`, `TimedTtsAdapter._executor` ni siquiera necesitó instanciar hilos trabajadores propios durante las 17 solicitudes reales de Edge TTS; los hilos transitorios observados pertenecen exclusivamente al resolvedor DNS estándar del *event loop* de Python y se cierran al 100 % con el loop (`active_after_loop_shutdown = 1`).

---

## 7. Política final de proveedores de voz en TutoIA V2

### Orden estricto de prioridad
1. **Prioridad 1 — Edge TTS (`es-CO-SalomeNeural`):** Proveedor primario exclusivo del backend V2, gratuito y sin API key, protegido por `connect_timeout=5 s`, `receive_timeout`, `asyncio.wait_for` (`10 s` por defecto), tope mid-stream de `2 MB` y máximo `4` síntesis concurrentes.
2. **Prioridad 2 — Web Speech API (`window.speechSynthesis` en navegador):** Respaldo estándar gratuito de costo cero. Ante cualquier error (`502`) o timeout/saturación (`504`) de Edge TTS, el backend devuelve `X-Tutoia-Speech-Fallback: browser_speech_synthesis` y `context.client_fallback = "browser_speech_synthesis"` para que el cliente locute localmente el texto del guion autorizado.
3. **Prioridad 3 — Gemini TTS (Deshabilitado por defecto, solo opt-in explícito con cuota):**
   - Controlado por `V2_ENABLE_GEMINI_TTS_FALLBACK=False` por defecto.
   - **La existencia de `GEMINI_API_KEY` en `.env` NO activa Gemini TTS en V2.**
   - Si se habilita explícitamente (`V2_ENABLE_GEMINI_TTS_FALLBACK=True`), queda restringido por `QuotaGuardedTtsAdapter` a `V2_GEMINI_TTS_MAX_FALLBACKS_PER_WINDOW` (`5` solicitudes por minuto por defecto); al agotarse dicha cuota, degrada automáticamente a la Prioridad 2 (Web Speech API) sin facturación descontrolada.
   - La configuración de voz de **V0 y V1 permanece 100 % intacta**.

### Limitaciones documentadas de disponibilidad
- **Limitaciones de Edge TTS:** Requiere conectividad HTTPS/WSS saliente hacia `speech.platform.bing.com:443`. Al ser un servicio en línea no sujeto a SLA empresarial, puede experimentar latencias variables (`~0.8 s – 3.6 s` medidas empíricamente), bloqueos por firewall institucional o indisponibilidad temporal.
- **Limitaciones de Web Speech API y operación *offline*:** **No se puede garantizar síntesis de voz *offline* sin verificar previamente en tiempo de ejecución que el navegador y el sistema operativo del equipo disponen de una voz local instalada** (`SpeechSynthesisVoice.localService === true` para `es-*` en `window.speechSynthesis.getVoices()`). Algunas voces de Chrome/Edge en Windows son remotas (`localService === false`) y también fallan sin internet, o en ciertos sistemas Linux/navegadores `getVoices()` puede retornar lista vacía. Por ello, en la Fase 3 el frontend deberá verificar `localService` y mantener siempre subtítulos/texto visible accesible en pantalla para que la experiencia conversacional nunca se bloquee aunque fallen todos los motores de audio.

---

## 8. Riesgos y limitaciones pendientes

1. **Traslado pendiente a rama Git independiente de V2:** Requiere tu autorización expresa para ejecutar `git switch -c <nombre-rama-v2>` (ver Sección 1.5) antes de iniciar la Fase 3.
2. **Latencia de arranque en guiones largos de Edge TTS:** Las mediciones reales mostraron entre `1.98 s` y `3.55 s` en enunciados de 2–3 oraciones (`WELCOME_INTRO`, `ASK_READY_CONFIRMATION`). En Fase 3 convendrá mostrar animación inmediata de preparación vocal en la esfera AURA y soportar cancelación vía `AbortController` si el estudiante decide avanzar con *Continuar* o interrumpir.
3. **Cancelación de adaptadores síncronos legados:** Mientras que `EdgeTtsAdapter` (asíncrono) cancela su socket inmediatamente al expirar `asyncio.wait_for`, si en algún entorno se activara manualmente el respaldo síncrono `GeminiTtsAdapter` (basado en cliente síncrono `google-genai`), su liberación efectiva del hilo trabajador depende del timeout HTTP interno configurado en el cliente (`gemini_timeout`). El cupo `_ConcurrencyLease` permanece protegido hasta que dicho hilo termina, impidiendo fugas.

---

## 9. Confirmación de preparación para la Fase 3

- **Estado técnico del backend V2:** **LISTO Y ESTABILIZADO.**
  - `126/126` pruebas automatizadas aprobadas (`0` fallos).
  - V0 y V1 verificados e intactos.
  - Consumo automático de Gemini TTS eliminado por defecto en V2.
  - Cancelación asíncrona cooperativa, cierre en `lifespan`, acotamiento de memoria/hilos y mediciones reales de Edge TTS verificados empíricamente.
  - Todos los archivos creados y refactorizados cumplen SRP y `≤ 250` líneas sin compactación artificial.
- **Paso previo inmediato al inicio de Fase 3:** Confirmar el nombre de la rama independiente de V2 y autorizar el cambio de rama seguro descrito en la Sección 1.5.
