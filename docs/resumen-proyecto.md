# Resumen Integral del Proyecto — TutoIA (UTS · 2026)

> Documento de referencia rápida sobre el estado actual de **TutoIA**: arquitectura real, funcionamiento de extremo a extremo, decisiones técnicas clave (incluyendo el flujo de voz y audio), librerías, API y base de datos.

---

## 1. ¿Qué es TutoIA?

**TutoIA** es una plataforma web inteligente con el avatar evaluador **AURA** (*Avatar Universitario para la Retroalimentación Académica*), orientada al análisis de documentos de grado institucionales (**F-DC-124** y **F-DC-125**) y a la simulación/evaluación de sustentaciones orales mediante procesamiento de lenguaje natural (PLN) en las **Unidades Tecnológicas de Santander (UTS)**.

Actualmente el repositorio convive en **dos capas**:
- **Plataforma principal (Clean Architecture · API `/api/v1`)**, dividida en:
  - **Módulo 1 · Análisis FDC** (`#/fdc`)
  - **Módulo 2 · Sala de Sustentación AURA** (`#/defense`)
  - **Módulo 3A · Exportación de Actas Oficiales** (PDF / DOCX)
  - **Módulo 3B · Historial, Evaluación Docente y Concordancia** (`#/history`)
- **Prototipo Legacy (`#/legacy` y `#/sala?s=<id>` · API `/api/*`)**, conservado por compatibilidad con la versión inicial del proyecto.

---

## 2. Arquitectura y estructura del repositorio

```text
TUTOIA/
├── README.md                          ← Guía de inicio rápido y directorio de documentación
├── iniciar.bat / iniciar_dev.bat      ← Scripts de arranque en Windows
├── docs/
│   ├── resumen-proyecto.md            ← Este documento (resumen integral actual)
│   ├── arquitectura.md                ← Decisiones de diseño del MVP V1
│   ├── requerimientos.md              ← Requerimientos del proyecto
│   └── reglas/                        ← Normativa obligatoria de ingeniería (Clean Architecture, SOLID, UI)
│       ├── README.md
│       ├── 01-arquitectura-y-srp.md
│       ├── 02-patrones-refactoring-guru.md
│       ├── 03-componentes-atomicos-ui.md
│       └── 04-diseno-frontend-academico.md
├── backend/
│   ├── .env / .env.example            ← Variables de entorno
│   ├── requirements.txt               ← Dependencias de producción
│   ├── requirements-dev.txt           ← Dependencias de pruebas (pytest, httpx)
│   ├── alembic.ini & alembic/         ← Migraciones de base de datos (0001, 0002, 0003)
│   ├── tests/                         ← Pruebas unitarias y de integración
│   └── app/
│       ├── main.py                    ← Punto de entrada FastAPI, rutas legacy y estáticos frontend/dist
│       ├── core/                      ← settings.py y container.py (inyección de dependencias)
│       ├── data/rubrica_uts.json      ← Rúbrica institucional
│       ├── domain/                    ← Entidades, puertos, eventos, excepciones, estrategias, estados, builders, servicios puros
│       ├── application/               ← DTOs, fachadas, casos de uso, pipelines (Chain of Responsibility), event bus
│       ├── infrastructure/            ← Adaptadores Gemini/Edge TTS/Heurísticos, lectores PDF/DOCX, SQLAlchemy, storage local
│       ├── presentation/              ← Routers v1 (fdc, defense, validation), esquemas HTTP y error handlers
│       └── services/                  ← Servicios del prototipo legacy (dialog, evaluator, llm, report)
└── frontend/
    ├── package.json & vite.config.js  ← Configuración Vite (proxy /api → localhost:8000 en dev)
    ├── tailwind.config.ts             ← Tailwind CSS (estilo Academic SaaS)
    ├── dist/                          ← Build de producción servido por FastAPI
    └── src/
        ├── App.jsx                    ← Navegación por hash (#/fdc, #/defense, #/history, #/legacy, #/sala)
        ├── domain/                    ← Modelos, puertos y reglas de negocio en TypeScript
        ├── infrastructure/            ← TutoiaApiFacade, httpClient, mappers, adaptadores de audio/descarga
        ├── presentation/
        │   ├── pages/                 ← FdcIngestionPage, DefenseRoomPage, HistoryAndValidationPage
        │   ├── hooks/                 ← useFdcIngestion, useDefenseSession, useDefenseAudio, useValidationDashboard
        │   ├── components/ui/         ← Átomos reutilizables (Button, Card, Input, Modal, FileDropzone, etc.)
        │   └── components/features/   ← Componentes por módulo (fdc/, defense/, validation/)
        ├── components/                ← Vistas del prototipo legacy (Landing, Sala, AvatarAURA, etc.)
        └── lib/                       ← Cliente HTTP y voz del navegador legacy (api.js, vozAula.js)
```

---

## 3. ¿Cómo funciona cada módulo?

### 3.1 Módulo 1 · Ingesta y análisis de documentos FDC (`F-DC-124` / `F-DC-125`)
1. El usuario sube un archivo (PDF o DOCX) desde `FdcIngestionPage` hacia `POST /api/v1/fdc/upload`.
2. El backend ejecuta un **pipeline de validación** (*Chain of Responsibility*) en `application/pipelines/fdc_ingestion/`:
   - Extensión y tipo MIME (`mime_extension_handler.py`)
   - Tamaño e integridad (`size_integrity_handler.py`)
   - Legibilidad y mínimo de caracteres (`text_readability_handler.py`)
   - Estructura institucional FDC (`fdc_structure_handler.py`)
   - Carga en Gemini Files API (`gemini_upload_handler.py`)
3. Según el tipo de documento (`FDC_124` propuesta o `FDC_125` informe final), una **Strategy** creada con `fdc_strategy_factory.py` guía el análisis estructurado con Gemini (`gemini_genai_adapter.py` + `resilient_ai_analyzer.py`).
4. El proyecto, documento y diagnóstico se persisten en SQLite/PostgreSQL con SQLAlchemy.

### 3.2 Módulo 2 · Sala de sustentación oral con AURA
La sala de sustentación **evalúa y dialoga por turnos sobre HTTP** y coordina voz, texto, estado de sesión (`PREPARING`, `AURA_SPEAKING`, `LISTENING_STUDENT`, `EVALUATING_TURN`, `COMPLETED`) y perfiles de jurado (`Strategy`).

#### Flujo de voz y audio (sin Gemini Live ni WebSockets)
> **Importante:** Este prototipo **no utiliza Gemini Live API ni conexiones WebSocket bidireccionales**. Funciona con un flujo secuencial por turnos sobre HTTP: **grabar audio → transcribir a texto → evaluar y generar respuesta en texto → sintetizar audio**.

1. **Grabación en el navegador**: `InteractiveMicRecorderAdapter.ts` captura el audio del micrófono con `MediaRecorder` (con detección opcional de silencio para envío automático) y lo envía por `POST /api/v1/defense/sessions/{session_id}/turns/audio`.
2. **Transcripción (STT · Audio → Texto)**: `submit_defense_turn.py` delega la transcripción a `GeminiTranscribeAdapter` usando vocabulario extraído del documento FDC.
3. **Evaluación y diálogo (Texto)**: Con la transcripción lista, el backend evalúa el turno y genera la siguiente pregunta/retro-pregunta mediante `GeminiDefenseDialogAdapter`. Si el proveedor falla o no está disponible, entra `FallbackDefenseDialogAdapter` junto con `HeuristicDefenseDialogAdapter` para no interrumpir la sesión.
4. **Síntesis de voz (TTS · Texto → Audio)**: El frontend solicita el audio de la nueva pregunta a `POST /api/v1/defense/sessions/{session_id}/tts`. El backend sintetiza la voz femenina de AURA usando el proveedor configurado en `TTS_PROVIDER`:
   - `gemini`: `GeminiTtsAdapter` (con modelos de respaldo)
   - `edge`: `EdgeTtsAdapter` (voz `es-CO-SalomeNeural` por defecto)
   - En el cliente, `AuraAudioPlayerAdapter.ts` reproduce el WAV/MP3 (con respaldo a voz del navegador mediante `spanishVoiceSelector.ts`).
5. **Respaldo por texto y dictado**: `DefenseTextFallbackForm.tsx` permite escribir manualmente o usar dictado nativo del navegador (`SpeechRecognition` / `webkitSpeechRecognition` vía `BrowserSpeechDictationAdapter.ts`) y enviarlo a `POST /api/v1/defense/sessions/{session_id}/turns/text`.

### 3.3 Módulo 3A · Exportación de Actas Oficiales
- Una vez completada la sustentación, `DefenseActaBuilder` construye el informe estructurado y `GET /api/v1/defense/sessions/{session_id}/report?format=pdf|docx` exporta el acta oficial en **PDF** (`reportlab`) o **Word (.docx)** (`python-docx`).

### 3.4 Módulo 3B · Historial, Evaluación Humana y Concordancia
- Permite listar el historial de sustentaciones con filtros (`fdc_type`, `state`, búsqueda `q`).
- Soporta evaluación paralela de **jurado humano (*Human-in-the-Loop*)** sobre sesiones completadas (`human_evaluations`).
- `concordance_calculator.py` (servicio de dominio puro) calcula métricas estadísticas entre AURA y los jurados humanos (como correlación de Pearson *r*, consolidación de veredictos y comparación por criterio).
- Permite exportar el dataset pareado en **CSV UTF-8 con BOM** (`GET /api/v1/validation/concordance/export.csv`).

---

## 4. Patrones de diseño utilizados

Siguiendo `docs/reglas/02-patrones-refactoring-guru.md`, el backend y frontend aplican patrones concretos sobre el dominio:
- **Chain of Responsibility**: pipeline de validación e ingesta FDC (`application/pipelines/fdc_ingestion/`).
- **Strategy**: análisis `FDC-124` vs. `FDC-125`, perfiles de jurado y políticas de etapa de sustentación.
- **Factory Method**: `fdc_strategy_factory.py` y `jury_strategy_factory.py`.
- **State**: transiciones válidas del ciclo de vida de la sustentación (`domain/states/defense_state.py`).
- **Adapter**: encapsulación de `google-genai`, `edge-tts`, lectores PDF/DOCX, SQLAlchemy y APIs de audio del navegador (`MediaRecorder`, `SpeechRecognition`).
- **Facade**: `FdcIngestionFacade`, `SustentacionFacade`, `ValidationHistoryFacade` y `TutoiaApiFacade` en frontend.
- **Builder**: `DefenseActaBuilder` para generar actas PDF y DOCX.
- **Observer**: `event_bus.py` y eventos de dominio (`fdc_events.py`, `defense_events.py`, `validation_events.py`).

---

## 5. Endpoints de la API

### API principal (`/api/v1`)
| Módulo | Método | Ruta | Descripción |
| :--- | :---: | :--- | :--- |
| FDC | `POST` | `/api/v1/fdc/upload` | Sube, valida y analiza un documento F-DC-124 o F-DC-125 |
| FDC | `GET` | `/api/v1/fdc/{document_id}` | Consulta el diagnóstico FDC persistido |
| Sustentación | `POST` | `/api/v1/defense/sessions` | Crea una sesión de sustentación desde un FDC analizado |
| Sustentación | `GET` | `/api/v1/defense/sessions/{session_id}` | Obtiene estado, turnos y pregunta activa |
| Sustentación | `POST` | `/api/v1/defense/sessions/{session_id}/tts` | Sintetiza a audio (WAV/MP3) la pregunta de AURA |
| Sustentación | `POST` | `/api/v1/defense/sessions/{session_id}/turns/audio` | Recibe audio grabado, transcribe (STT) y evalúa el turno |
| Sustentación | `POST` | `/api/v1/defense/sessions/{session_id}/turns/text` | Recibe respuesta en texto y evalúa el turno |
| Acta | `GET` | `/api/v1/defense/sessions/{session_id}/report` | Exporta el acta oficial (`?format=pdf\|docx`) |
| Validación | `GET` | `/api/v1/validation/history` | Lista historial de sustentaciones con filtros |
| Validación | `GET` | `/api/v1/validation/sessions/{session_id}/human-evaluations` | Lista evaluaciones humanas de una sesión |
| Validación | `POST` | `/api/v1/validation/sessions/{session_id}/human-evaluations` | Registra evaluación de jurado humano |
| Validación | `GET` | `/api/v1/validation/concordance` | Obtiene reporte estadístico AURA vs. jurado humano |
| Validación | `GET` | `/api/v1/validation/concordance/export.csv` | Exporta dataset pareado en CSV UTF-8 con BOM |

### Endpoints legacy y sistema (`/api`)
`GET /api/health`, `GET /api/rubrica`, `POST /api/sesiones`, `GET /api/sesiones/{sid}`, `POST /api/sesiones/{sid}/iniciar`, `POST /api/sesiones/{sid}/responder`, `POST /api/sesiones/{sid}/acta`, `GET /api/reportes/{archivo}`.

---

## 6. Base de datos y migraciones

- ORM: **SQLAlchemy 2.0+** (SQLite local por defecto en `sqlite:///./tutoia_dev.db`, compatible con PostgreSQL vía `psycopg[binary]`).
- Migraciones **Alembic** (`backend/alembic/versions/`):
  - `0001_create_fdc_core_tables.py` — tablas base de proyectos, documentos FDC y análisis.
  - `0002_create_defense_tables.py` — sesiones y turnos de sustentación.
  - `0003_create_human_evaluations_table.py` — evaluaciones humanas para concordancia.
- Con `DB_AUTO_CREATE=true`, FastAPI crea automáticamente las tablas faltantes al arrancar.

---

## 7. Librerías y tecnologías

### Backend (`backend/requirements.txt` y `requirements-dev.txt`)
| Librería | Versión mínima | Uso en el proyecto |
| :--- | :--- | :--- |
| `fastapi` | `>=0.110` | Framework web y API REST |
| `uvicorn[standard]` | `>=0.29` | Servidor ASGI |
| `python-dotenv` | `>=1.0` | Carga de variables desde `.env` |
| `pydantic` / `pydantic-settings` | `>=2.7` / `>=2.3` | Validación de esquemas y configuración tipada |
| `sqlalchemy` | `>=2.0.30` | ORM y acceso a base de datos |
| `alembic` | `>=1.13` | Migraciones de esquema |
| `psycopg[binary]` | `>=3.1` | Driver PostgreSQL (producción) |
| `google-genai` | `>=2.30.1` | SDK oficial de Gemini (Análisis FDC, Dialog, Transcribe y TTS) |
| `edge-tts` | `>=6.1.12` | Síntesis de voz neural de respaldo / local (`TTS_PROVIDER=edge`) |
| `openai` | `>=1.30` | Cliente OpenAI-compatible del prototipo legacy |
| `python-multipart` | `>=0.0.9` | Recepción de archivos (`UploadFile`) FDC y audio |
| `pypdf` | `>=4.2` | Extracción de texto de documentos PDF |
| `python-docx` | `>=1.1` | Lectura de FDC en DOCX y exportación de actas `.docx` |
| `reportlab` | `>=4.2.0` | Generación de actas oficiales en PDF |
| `pytest` / `httpx` *(dev)* | `>=8` / `>=0.27` | Pruebas unitarias y de integración |

### Frontend (`frontend/package.json`)
| Librería | Versión | Uso en el proyecto |
| :--- | :--- | :--- |
| `react` / `react-dom` | `^18.3.1` | Biblioteca de interfaz de usuario |
| `lucide-react` | `^1.81.0` | Iconografía |
| `vite` / `@vitejs/plugin-react` | `^5.4.2` / `^4.3.1` | Bundler y servidor de desarrollo con proxy `/api` |
| `tailwindcss` / `postcss` / `autoprefixer` | `^3.4.19` | Estilos utilitarios (*Academic SaaS*) |
| `typescript` | `^7.0.2` | Tipado estático en `domain/`, `infrastructure/` y `presentation/` |

---

## 8. Variables de entorno principales (`backend/.env.example`)

- **Modo legacy / motor local**: `LLM_MODE` (`mock` | `live`), `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`.
- **Base de datos**: `DATABASE_URL` (`sqlite:///./tutoia_dev.db` o PostgreSQL), `DB_AUTO_CREATE`.
- **Gemini**: `GEMINI_API_KEY`, `GEMINI_ANALYSIS_MODEL`, `GEMINI_DIALOG_MODEL`, `GEMINI_TRANSCRIBE_MODEL`, y sus listas `*_FALLBACK_MODELS`, reintentos y timeouts.
- **Voz de AURA (TTS)**: `TTS_PROVIDER` (`gemini` | `edge`), `GEMINI_TTS_MODEL`, `GEMINI_TTS_FALLBACK_MODELS`, `GEMINI_TTS_VOICE` (por defecto `Aoede`), `EDGE_TTS_VOICE` (`es-CO-SalomeNeural`), `EDGE_TTS_RATE`, `EDGE_TTS_PITCH`.
- **Límites FDC**: `FDC_MAX_UPLOAD_MB`, `FDC_MIN_TEXT_CHARS`.

---

## 9. Ejecución rápida

- **Producción / demo (backend sirve `frontend/dist`)**:
  1. En `frontend/`: `npm run build`
  2. En `backend/`: `.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
  3. Abrir `http://localhost:8000`
- **Desarrollo frontend con recarga en caliente**: además de Uvicorn en `:8000`, ejecutar `npm run dev` en `frontend/` (`http://localhost:5173`, con proxy automático de `/api` a `:8000`).
