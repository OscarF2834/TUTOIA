# TutoIA V2 — Fase 1: Diagnóstico y Preparación Arquitectónica (Aprobado con Ajustes)

> **Proyecto:** TutoIA — Plataforma de sustentación académica inteligente (UTS · 2026)  
> **Agente evaluador:** AURA (Avatar Universitario para la Retroalimentación Académica)  
> **Rama base:** `dev`  
> **Estado:** Arquitectura aprobada con ajustes vinculantes · Fase 2 autorizada

---

## 0. Decisiones arquitectónicas vinculantes (Aprobación Fase 1)

1. **Inmutabilidad funcional de V0 y V1:** Tanto el prototipo Legacy (V0) como la plataforma modular (V1) conservan íntegramente sus rutas, configuración de proveedores de voz, cantidad de preguntas (4 en V1) y contratos HTTP.
2. **Aislamiento visual y funcional de V2:** V2 opera bajo rutas, fachada y componentes propios (`/api/v2/aura/*` y `#/v2`), reutilizando casos de uso, puertos, adaptadores y entidades existentes sin acoplar ni contaminar V0/V1.
3. **Progreso real obligatorio en Fase 4 (SSE o equivalente):** La comunicación de hitos reales del pipeline de análisis documental mediante Server-Sent Events (SSE) o mecanismo equivalente es **obligatoria en la Fase 4** (no opcional).
4. **Esquema evaluativo exclusivo de V2 (3 preguntas principales + contrapreguntas configurables):** V2 formulará **exactamente tres preguntas principales** adaptadas al F-DC-125, con contrapreguntas dinámicas sujetas a un límite configurable en V2, sin alterar las 4 preguntas base de V1.
5. **Modelo conversacional secuencial con interrupción controlada:** La interacción oral inicial de V2 es **secuencial por turnos con interrupción controlada** (corte inmediato de reproducción de AURA para ceder turno al estudiante). **No** constituye ni debe presentarse como un canal _full-duplex_ simultáneo.
6. **Cero costos adicionales ni dependencias pesadas:** Prohibido integrar APIs de pago nuevas, suscripciones adicionales o librerías pesadas innecesarias.
7. **Liberación estricta de recursos:** Todo componente de V2 debe garantizar limpieza determinista de `AudioContext`/fuentes de audio, tracks de micrófono (`MediaStream`), conexiones SSE/HTTP, _event listeners_, ciclos `requestAnimationFrame` y peticiones canceladas (`AbortController`), evitando cachés ilimitadas o acumulación de buffers en memoria.
8. **Validación empírica de métricas:** Los valores de latencia y consumo de RAM/CPU consignados en este diagnóstico son estimaciones preliminares que **deberán validarse mediante mediciones reales** sobre el equipo objetivo (16 GB RAM, Intel Core Ultra, gráficos integrados).

---

## 1. Diagnóstico de la arquitectura existente

El repositorio mantiene una coexistencia ordenada de **V0 (Prototipo Legacy)** y **V1 (Plataforma modular)** sobre un mismo backend FastAPI y un frontend React + Vite + TypeScript/Tailwind CSS.

### 1.1 Backend (`backend/app/`)

- **V0 Legacy:** Implementado en `backend/app/main.py` y `backend/app/services/` bajo las rutas `/api/sesiones`, `/api/health`, `/api/rubrica` y `/api/reportes`. Al final de `main.py` se registra V1 mediante `register_fdc_module(app)` (`backend/app/presentation/app_factory.py`).
- **V1 Clean Architecture:** Separa estrictamente capas (`domain/`, `application/`, `infrastructure/`, `presentation/`) cableadas en `backend/app/core/container.py` con SQLAlchemy 2.0 (SQLite local / PostgreSQL) y los 8 patrones obligatorios de `docs/reglas/02-patrones-refactoring-guru.md`:
  - **Módulo 1 (FDC):** `/api/v1/fdc/upload` y `/api/v1/fdc/{document_id}` (`fdc_router.py`) con pipeline _Chain of Responsibility_ (5 eslabones: tamaño/integridad, MIME/extensión, legibilidad, estructura FDC, subida a Gemini), _Factory Method_ + _Strategy_ (`FDC_124` / `FDC_125`) y extracción estructurada con título, autores (`Project.formatted_authors_greeting()`), síntesis académica, hallazgos de coherencia y vacíos de sustentación.
  - **Módulo 2 (Sustentación AURA):** `/api/v1/defense/sessions/*` (`defense_router.py`) con máquina de estados `backend/app/domain/states/defense_state.py` (`PREPARING` → `AURA_SPEAKING` ⇄ `LISTENING_STUDENT` → `EVALUATING_TURN` → `COMPLETED`), estrategias de jurado (`jury_profile_strategy.py`) y etapa documental (`defense_stage_policy.py`), TTS (`FallbackTtsAdapter` con `GeminiTtsAdapter` + `EdgeTtsAdapter`), STT (`GeminiTranscribeAdapter`) y respaldo heurístico (`FallbackDefenseDialogAdapter`).
  - **Módulo 3 (Evaluación, Actas y Validación):** Rúbrica institucional en `backend/app/data/rubrica_uts.json` (Pertinencia 30 %, Coherencia 25 %, Fundamentación 25 %, Metodología 20 %), exportación de actas PDF/DOCX (_Builder_) y validación docente/concordancia en `validation_router.py`.

### 1.2 Frontend (`frontend/src/`)

- **Navegación:** Enrutamiento por hash en `frontend/src/App.jsx` (`#/fdc`, `#/defense`, `#/history`, `#/legacy`, `#/sala?s=<id>`) con barra de navegación superior.
- **Capas V1:** `domain/` (modelos, puertos, reglas puras), `infrastructure/` (`TutoiaApiFacade`, `httpClient`, mappers y adaptadores de audio en `infrastructure/audio/`) y `presentation/` (átomos cerrados en `components/ui/`, features por módulo, hooks y páginas).
- **Hallazgo normativo relevante:** `docs/reglas/04-diseno-frontend-academico.md` define estética _Academic SaaS_ clara para V1 y prohíbe fondos oscuros o neón en dicha interfaz. En contraste, **V2 exige expresamente tema oscuro e identidad futurista tipo JARVIS** en una experiencia independiente. Además, el repositorio ya incluye `frontend/src/presentation/components/features/defense/AuraJarvisCore.tsx` (esfera JARVIS oscura en Canvas 2D), lo que confirma la viabilidad de aislar el sistema visual de V2 sin contaminar V1 ni los átomos base de `components/ui/`.

---

## 2. Componentes reutilizables para V2

### 2.1 Backend (reutilización directa sin duplicar lógica)

- **Módulo 1 completo:** `FdcIngestionFacade`, `IngestAndAnalyzeFdcUseCase`, pipeline `application/pipelines/fdc_ingestion/*`, `FdcStrategyFactory`, `Fdc125FinalReportStrategy`, `ResilientAiAnalyzer`, `DocumentReaderAdapter`, `LocalFileStorage` y repositorios SQLAlchemy.
- **Módulo 2 y 3:** `SustentacionFacade`, `SubmitDefenseTurnUseCase`, `ExportDefenseActaUseCase`, `JsonRubricProviderAdapter`, `backend/app/data/rubrica_uts.json`, `JuryStrategyFactory`, `FallbackDefenseDialogAdapter`, `ActaBuilderFactory` y `InMemoryEventBus`.
- **Voz y normalización:** `SpeechTtsPort`, `EdgeTtsAdapter` (`es-CO-SalomeNeural`), `FallbackTtsAdapter`, `GeminiTranscribeAdapter`, `normalize_speech_text` (`backend/app/domain/services/speech_normalizer.py`) y `Project.formatted_authors_greeting()` (`backend/app/domain/entities/project.py`).

### 2.2 Frontend (reutilización directa en fases posteriores)

- **Comunicación y dominio:** `TutoiaApiFacade.ts`, `httpClient.ts`, `fdcMapper.ts`, `defenseMapper.ts`, modelos `fdc.ts` / `defense.ts`, reglas `fdcFileRules.ts` y `defenseRules.ts`, y `browserDownloadAdapter.ts`.
- **Audio e interacción:**
  - `AuraAudioPlayerAdapter.ts`: reproducción Web Audio API con `AnalyserNode` (28 bandas de frecuencia), desbloqueo de _autoplay_ por gesto, `stop()` con fade-out limpio y liberación de nodos, y fallback gratuito a `speechSynthesis`.
  - `InteractiveMicRecorderAdapter.ts`: grabación `MediaRecorder`, telemetría RMS + 28 bandas en tiempo real, detección de silencio y cierre explícito de tracks de micrófono (`releaseStream()`).
  - `BrowserSpeechDictationAdapter.ts`: dictado continuo gratuito en navegador (`es-CO`) para detección de confirmaciones verbales y respaldo local.
  - `wavEncoder.ts` y `spanishVoiceSelector.ts`.
- **Base visual:** `AuraJarvisCore.tsx` como referencia técnica del renderizador Canvas 2D reactivo a `audioLevel` y `frequencyBins`.

---

## 3. Componentes nuevos necesarios

### 3.1 Backend

1. **Estrategia/Catálogo de guiones autorizados y `SynthesizeV2SpeechUseCase` (Fase 2):**
   - En V1, `synthesize_aura_speech.py` exige un `session_id` existente y valida contra `session.authorized_tts_texts()`. En V2, AURA habla en etapas previas a la sesión (Etapas 1–4).
   - **Restricción de seguridad:** Prohibido exponer síntesis de texto arbitrario. Se utiliza un catálogo cerrado de identificadores de guion (`script_id`) con parámetros dinámicos estrictamente validados y acotados en longitud/caracteres, timeout de síntesis, protección contra abuso por tasa de solicitudes y cero almacenamiento o caché ilimitada de buffers de audio.
   - **Proveedor TTS V2:** Instancia independiente en `Container` que fija `EdgeTtsAdapter` (`es-CO-SalomeNeural`) como proveedor primario para V2 con respaldo gratuito/existente sin modificar el `tts_adapter` de V1 ni `Settings.TTS_PROVIDER`.
2. **Progreso real de análisis documental vía SSE o equivalente (Obligatorio en Fase 4):**
   - Canal de progreso en tiempo real acoplado a los eslabones reales de `Chain of Responsibility` (`validating` → `reading` → `uploading` → `analyzing` → `completed`), garantizando cierre limpio de la conexión ante completitud, error o desconexión del cliente.
3. **Política de sustentación V2 con 3 preguntas principales y límite configurable de contrapreguntas (Fase 5):**
   - Estrategia específica para V2 (`F-DC-125`) que planifica **exactamente 3 preguntas principales** fundamentadas en el documento y controla dinámicamente el máximo configurable de contrapreguntas sin tocar `FinalReportStagePolicy` ni las 4 preguntas de V1.
4. **Router independiente `/api/v2/aura/*` y fachada `AuraV2Facade`:**
   - Endpoints aislados bajo `/api/v2/aura` que orquestan V2 sin modificar `/api/v1/*`.

### 3.2 Frontend (Fases 3 a 5)

1. **Máquina de estados conversacional secuencial V2 (`domain/states/auraV2StateMachine.ts`):**
   - Patrón _State_ puro en TypeScript que modela el flujo secuencial con interrupción controlada y deriva los 6 estados visuales (`bienvenida`, `hablando`, `escuchando`, `analizando`, `evaluando`, `finalizado`).
2. **Controlador de voz secuencial con interrupción controlada (`AuraV2VoiceController.ts`):**
   - Gestiona cola finita y cancelable de locuciones, corte inmediato de reproducción de AURA cuando el estudiante interrumpe (para pasar ordenadamente al estado de escucha, sin pretender audio _full-duplex_), caché acotada con liberación explícita de `Blob`/URLs y limpieza integral en `dispose()`.
3. **Esfera central V2 (`AuraV2Sphere.tsx` + `auraV2SphereRenderer.ts`) y vistas por etapa (`AuraV2Page.tsx`):**
   - Interfaz oscura tipo JARVIS responsive, accesible y desacoplada de V1, cancelando `requestAnimationFrame`, listeners y `AbortController` al desmontar cada etapa.

---

## 4. Archivos propuestos para crear

### 4.1 Backend (`backend/app/`)

```text
backend/app/
├── core/
│   └── v2_container_wiring.py                 # Ensamblaje DI exclusivo de V2 (mantiene container.py <= 250 líneas)
├── domain/
│   ├── exceptions/
│   │   └── aura_v2_exceptions.py              # Excepciones semánticas de V2 (guion inválido, parámetros, rate limit, timeout)
│   └── strategies/
│       └── aura_v2_script_policy.py           # Catálogo cerrado y validación estricta de guiones autorizados V2
├── application/
│   ├── dto/
│   │   └── aura_v2_dtos.py                    # Comandos y respuestas tipadas del flujo V2
│   ├── facades/
│   │   └── aura_v2_facade.py                  # Fachada de aplicación de TutoIA V2
│   └── use_cases/
│       └── synthesize_v2_speech.py            # SynthesizeV2SpeechUseCase (TTS restringido con timeout y rate guard)
├── infrastructure/
│   └── adapters/
│       └── v2_tts_safety_adapters.py          # Decorador de timeout TTS, respaldo sin costo y limitador en memoria acotado
└── presentation/
    └── api/
        └── v2/
            ├── __init__.py
            ├── routers/
            │   ├── __init__.py
            │   └── aura_v2_router.py          # Endpoint POST /api/v2/aura/speech (y futuros endpoints V2)
            └── schemas/
                ├── __init__.py
                └── aura_v2_http_schemas.py    # Esquemas HTTP Pydantic v2 con límites estrictos
```

_(Más archivos de Fase 4 y 5 para SSE de análisis F-DC-125 y sesión V2 de 3 preguntas principales.)_

### 4.2 Frontend (`frontend/src/` — Fases 3 a 5)

```text
frontend/src/
├── domain/
│   ├── models/auraV2.ts
│   ├── ports/auraV2ApiPort.ts
│   ├── rules/auraV2Scripts.ts
│   └── states/auraV2StateMachine.ts
├── infrastructure/
│   └── audio/AuraV2VoiceController.ts
└── presentation/
    ├── components/features/v2/
    │   ├── AuraV2Shell.tsx
    │   ├── AuraV2Sphere.tsx
    │   ├── AuraV2ControlDock.tsx
    │   ├── AuraV2WelcomeStage.tsx
    │   ├── AuraV2UploadStage.tsx
    │   ├── AuraV2ReadyStage.tsx
    │   ├── AuraV2DefenseStage.tsx
    │   └── AuraV2EvaluationStage.tsx
    ├── hooks/useAuraV2Experience.ts
    ├── pages/AuraV2Page.tsx
    └── utils/auraV2SphereRenderer.ts
```

---

## 5. Archivos existentes que requieren modificaciones y justificación

| Archivo existente                                    |   Fase   | Modificación propuesta                                                                                                                  | Justificación                                                                                                    |
| :--------------------------------------------------- | :------: | :-------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| `backend/app/core/container.py`                      |  Fase 2  | Delegar construcción de `aura_v2_facade` a `v2_container_wiring.py` (manteniendo `container.py` ≤ 250 líneas y 100 % compatible con V1) | Inyectar dependencias de V2 (`EdgeTtsAdapter` `es-CO-SalomeNeural` primario) sin alterar el `tts_adapter` de V1. |
| `backend/app/presentation/api/dependencies.py`       |  Fase 2  | Agregar `get_aura_v2_facade()`                                                                                                          | Proveer `AuraV2Facade` a los routers `/api/v2/aura/*`.                                                           |
| `backend/app/presentation/app_factory.py`            |  Fase 2  | Incluir `aura_v2_router` bajo `/api/v2`                                                                                                 | Registrar rutas independientes de V2 sin alterar `/api/v1` ni rutas Legacy en `main.py`.                         |
| `backend/app/presentation/error_handlers.py`         |  Fase 2  | Mapear códigos HTTP para excepciones V2 (`429` abuso/rate-limit, `504` timeout TTS, `422` guion/parámetros inválidos)                   | Traducción uniforme `FdcDomainError` → respuesta JSON HTTP tipada sin lógica de errores en routers.              |
| `frontend/src/infrastructure/api/TutoiaApiFacade.ts` | Fase 3/4 | Implementar métodos del puerto `IAuraV2ApiPort`                                                                                         | Preservar `TutoiaApiFacade` como único punto de comunicación HTTP/SSE del cliente.                               |
| `frontend/src/App.jsx`                               |  Fase 3  | Reconocer ruta `#/v2` aislada visualmente                                                                                               | Mantener intactas las vistas y barra de navegación de V0 y V1.                                                   |
| `docs/reglas/04-diseno-frontend-academico.md`        |  Fase 3  | Añadir adenda de alcance visual para `#/v2`                                                                                             | Documentar formalmente el aislamiento del tema oscuro JARVIS de V2 respecto al _Academic SaaS_ de V1.            |

---

## 6. Propuesta de rutas independientes para V2

### 6.1 Frontend (Hash Routing — Fase 3+)

- `#/v2` → Experiencia conversacional independiente TutoIA V2.
- `#/v2?session=<uuid>` / `#/v2?fdc=<uuid>` → Reanudación controlada.

### 6.2 Backend (REST / SSE API)

- **Fase 2 (actual):**
  - `POST /api/v2/aura/speech` → Síntesis TTS restringida por `script_id` autorizado y parámetros dinámicos validados (`EdgeTtsAdapter` `es-CO-SalomeNeural` primario + respaldo sin costo adicional).
- **Fase 4 (obligatorio):**
  - `POST /api/v2/aura/fdc/upload-stream` → Ingesta F-DC-125 reutilizando el pipeline de Módulo 1 con emisión SSE de progreso real por etapa documental.
- **Fase 5:**
  - `POST /api/v2/aura/sessions` (y endpoints de turno V2 o parametrización aislada) → Sesión de sustentación V2 con **exactamente 3 preguntas principales** sobre el F-DC-125 y límite configurable de contrapreguntas, reutilizando evaluación y actas de Módulo 3.

---

## 7. Propuesta de máquina de estados conversacional (Secuencial con interrupción controlada)

El modelo conversacional es **estrictamente secuencial por turnos con interrupción controlada** (cuando AURA habla, el estudiante puede cortar la locución para tomar la palabra; nunca se procesan ni mezclan flujos bidireccionales _full-duplex_ simultáneos):

```mermaid
stateDiagram-v2
    [*] --> WELCOME_AUDIO_LOCKED
    WELCOME_AUDIO_LOCKED --> WELCOME_SPEAKING : userGesture / autoplayAllowed
    WELCOME_SPEAKING --> WELCOME_READY : speechEnded / userInterrupt
    WELCOME_READY --> AWAITING_DOCUMENT : clickContinuar

    AWAITING_DOCUMENT --> ANALYZING_DOCUMENT : submitFdc125Stream
    ANALYZING_DOCUMENT --> AWAITING_DOCUMENT : streamError (cleanup + retry)
    ANALYZING_DOCUMENT --> DOCUMENT_SUMMARY : sseAnalysisCompleted

    DOCUMENT_SUMMARY --> AWAITING_READY_CONFIRM : summarySpoken / userInterrupt
    AWAITING_READY_CONFIRM --> PREPARING_DEFENSE : studentConfirmed (voz o botón)

    PREPARING_DEFENSE --> DEFENSE_AURA_SPEAKING : v2SessionCreated (3 preguntas base)
    DEFENSE_AURA_SPEAKING --> DEFENSE_LISTENING : speechEnded / controlledInterrupt
    DEFENSE_LISTENING --> DEFENSE_EVALUATING : answerSubmitted (audio o texto)
    DEFENSE_EVALUATING --> DEFENSE_AURA_SPEAKING : nextBaseOrFollowUp (<= maxFollowUps)
    DEFENSE_EVALUATING --> DEFENSE_COMPLETED : thirdQuestionFlowCompleted

    DEFENSE_COMPLETED --> [*]
```

### 7.1 Mapeo hacia los 6 estados visuales de la esfera AURA

| Estado visual    | Estados conversacionales asociados                                 | Gestión de recursos asociada                                                                                   |
| :--------------- | :----------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| **`bienvenida`** | `WELCOME_AUDIO_LOCKED`, `WELCOME_READY`                            | Micrófono inactivo; Canvas 2D activo con limpieza de `rafId` al desmontar.                                     |
| **`hablando`**   | `WELCOME_SPEAKING`, `DOCUMENT_SUMMARY`, `DEFENSE_AURA_SPEAKING`    | `AudioBufferSourceNode` activo; micrófono de grabación cerrado para evitar realimentación.                     |
| **`escuchando`** | `AWAITING_DOCUMENT`, `AWAITING_READY_CONFIRM`, `DEFENSE_LISTENING` | Reproductor de AURA detenido (`stop()`); `MediaStream` activo solo durante captura oral y liberado al detener. |
| **`analizando`** | `ANALYZING_DOCUMENT`, `PREPARING_DEFENSE`                          | Conexión SSE controlada por `AbortController`; mensajes hablados ligados a eventos reales recibidos.           |
| **`evaluando`**  | `DEFENSE_EVALUATING`                                               | Tracks de micrófono cerrados; petición HTTP cancelable mediante `AbortController`.                             |
| **`finalizado`** | `DEFENSE_COMPLETED`                                                | Audio y micrófono liberados; resultados de rúbrica M3 y exportación de acta disponibles.                       |

---

## 8. Alternativas gratuitas para voz (Modelo secuencial con interrupción controlada)

> **Nota metodológica:** Los valores de latencia y memoria en las tablas siguientes son **estimaciones teóricas preliminares** para el equipo objetivo (16 GB RAM, Intel Core Ultra, gráficos integrados) y **deberán verificarse con mediciones empíricas reales** en cada fase.

### 8.1 Síntesis de voz (TTS — AURA habla)

| Opción                                                                                                                      | Costo                | RAM / CPU (estimado a medir)                              | Latencia (estimada a medir) | Rol en arquitectura V2                                                                                                                                               |
| :-------------------------------------------------------------------------------------------------------------------------- | :------------------- | :-------------------------------------------------------- | :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`edge-tts` (`es-CO-SalomeNeural`)**                                                                                       | Gratis (sin API key) | Bajo (~20–40 MB en proceso Python, sin caché persistente) | ~0.6–1.5 s según longitud   | **Proveedor primario obligatorio en Backend V2.**                                                                                                                    |
| **Respaldo sin costo adicional** (`GeminiTtsAdapter` con clave actual si disponible + `speechSynthesis` local en navegador) | \$0 adicional        | 0 MB extra en servidor para fallback Web Speech           | < 0.2 s en navegador        | **Mecanismo de respaldo escalonado:** si Edge TTS falla o excede timeout, cae a respaldo configurado o cabecera/estado que activa `speechSynthesis` local sin costo. |

### 8.2 Reconocimiento de voz (STT — Estudiante habla en su turno)

| Opción                                            | Costo                       | RAM / CPU (estimado a medir) | Rol en arquitectura V2                                                                        |
| :------------------------------------------------ | :-------------------------- | :--------------------------- | :-------------------------------------------------------------------------------------------- |
| **Web Speech API (`SpeechRecognition`, `es-CO`)** | Gratis                      | 0 MB backend                 | Confirmación verbal en Etapa 4 y respaldo gratuito en navegador.                              |
| **Gemini Transcribe** _(adaptador actual)_        | \$0 adicional (tier actual) | 0 MB local                   | Transcripción principal de turnos evaluables en Etapa 5 con `custom_vocabulary` del F-DC-125. |

### 8.3 Interrupción controlada (sin full-duplex)

- Durante el turno de habla de AURA, el estudiante dispone de un control inmediato accesible (_«Interrumpir a AURA»_ / tecla dedicada) que detiene instantáneamente el buffer de audio (`AuraAudioPlayerAdapter.stop()`), libera el nodo Web Audio y abre seguidamente el turno de escucha del estudiante.
- Si en Fase 5 se habilita disparo opcional por umbral acústico, este operará únicamente como disparador de corte secuencial (con `echoCancellation: true` y liberación limpia de tracks), nunca como conversación bidireccional simultánea.

---

## 9. Riesgos técnicos y limitaciones

1. **Bloqueo de _Autoplay_ del navegador (Etapa 1):** Requiere gesto del usuario cuando el navegador suspende `AudioContext`.
2. **Dependencia de red de `edge-tts`:** `edge-tts` consume el servicio gratuito de síntesis de Microsoft Edge sin API key; ante caída de red o bloqueo externo, el timeout estricto de V2 y el respaldo sin costo evitan colgar la interfaz.
3. **Fugas de memoria o dispositivos retenidos:** Si no se liberan `ObjectURL`, buffers de audio, streams SSE, `MediaStreamTrack` o `requestAnimationFrame`, el navegador degradaría memoria en equipos de 16 GB. Se mitiga prohibiendo cachés ilimitadas y exigiendo métodos `dispose()`/`AbortController` verificables.
4. **Aislamiento 3 preguntas (V2) vs. 4 preguntas (V1):** En Fase 5 no debe modificarse `FinalReportStagePolicy` de V1; V2 inyectará su propia política de 3 preguntas principales y límite configurable de contrapreguntas.
5. **Ausencia de metadatos en F-DC-125 mal estructurados:** Si el documento no trae nombres de autores claros, los guiones parametrizados de V2 usan variantes seguras sin inventar nombres.

---

## 10. Plan de implementación por fases (Actualizado)

| Fase                        | Alcance autorizado                            | Entregables verificables                                                                                                                                                                                                                                                                                                                                    |
| :-------------------------- | :-------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fase 1** _(completada)_   | Preparación arquitectónica                    | Diagnóstico aprobado con ajustes vinculantes en este documento.                                                                                                                                                                                                                                                                                             |
| **Fase 2** _(en ejecución)_ | Base Backend V2 y TTS conversacional          | Catálogo de guiones autorizados, `SynthesizeV2SpeechUseCase`, DTOs/esquemas HTTP, `AuraV2Facade`, router `POST /api/v2/aura/speech` (`EdgeTtsAdapter` `es-CO-SalomeNeural` primario + respaldo sin costo, timeout y rate-limit acotado), DI en `Container`, registro en `app_factory.py`, pruebas unitarias/integración/regresión V0-V1 e informe Markdown. |
| **Fase 3**                  | Núcleo Frontend V2 y Etapa 1                  | Máquina de estados secuencial, `AuraV2VoiceController` con liberación estricta de recursos, esfera JARVIS (6 estados visuales), ruta aislada `#/v2` y Etapa 1 (Bienvenida + botón Continuar).                                                                                                                                                               |
| **Fase 4**                  | Etapas 2, 3 y 4 con progreso real obligatorio | Endpoint SSE (o equivalente) de progreso real del pipeline F-DC-125, mensajes hablados sincronizados con eventos reales, identificación de título/estudiantes y Etapa 4 de confirmación.                                                                                                                                                                    |
| **Fase 5**                  | Etapas 5 y 6 (3 preguntas V2 + evaluación M3) | Estrategia V2 de **exactamente 3 preguntas principales** sobre F-DC-125 con contrapreguntas dinámicas y límite configurable, interrupción controlada secuencial y evaluación final reutilizando rúbrica y actas de Módulo 3.                                                                                                                                |
| **Fase 6**                  | Medición empírica y regresión final           | Mediciones reales de latencia y memoria en el equipo objetivo, pruebas de liberación de recursos, accesibilidad y regresión integral V0/V1/V2.                                                                                                                                                                                                              |
