# TutoIA V2 — Informe Fase 4.2A: Backend SSE de Análisis F-DC-125

> **Rama:** `feat/tutoia-v2` (`dev` y `main` intactas en `f1a9f7b1`)  
> **Commit de cierre Fase 4.1:** `05c628216dda9fc3d89b6c11481c79adb37d4d31` (`05c6282`, `13` archivos; excluidos `README.md` y `docs/resumen-proyecto.md`)  
> **Stack verificado:** `fastapi 0.165.0`, `starlette 1.10.0` (SSE nativo con `StreamingResponse`, `0` dependencias nuevas)  
> **Estado Fase 4.2A:** Implementada sin commit, sin frontend, sin llamadas reales a Gemini

## 1. Arquitectura implementada
- Se definió `AnalysisProgressPort` y `AnalysisProgressStage` en `domain/` (cero dependencias de FastAPI/HTTP/SSE).
- Se añadió soporte **opcional y retrocompatible** `progress: AnalysisProgressPort | None = None` en `FdcIngestionContext`, `IngestionHandler.handle()`, `IngestAndAnalyzeFdcUseCase.execute()` y `FdcIngestionFacade.upload()`, sin duplicar el pipeline ni alterar V0/V1.
- `v2_sse_stream_adapter.py` ejecuta la ingesta M1 en un hilo dedicado (`asyncio.to_thread`) con **su propia sesión SQLAlchemy thread-safe**, emitiendo eventos a una cola acotada (`maxsize=32`) mediante `loop.call_soon_threadsafe` para no bloquear el *event loop*.
- Soporte de cancelación cooperativa (`threading.Event` ante `request.is_disconnected()` o `CancelledError`), timeout configurable (`V2_ANALYSIS_STREAM_TIMEOUT_SECONDS=90.0`) y **único evento terminal** (`analysis_completed` o `analysis_error`).

## 2. Archivos creados y modificados (producción ≤ 250 líneas)
| Archivo | Líneas | Tipo | Propósito |
| :--- | :---: | :--- | :--- |
| `backend/app/domain/ports/analysis_progress_port.py` | 32 | Creado | Puerto puro `AnalysisProgressPort` y enum `AnalysisProgressStage`. |
| `backend/app/application/dto/fdc_ingestion_dto.py` | 45 | Modificado | Campo opcional `progress` en `FdcIngestionContext`. |
| `backend/app/application/pipelines/fdc_ingestion/base_handler.py` | 53 | Modificado | Emite hitos reales de validación/extracción/análisis y chequea cancelación cooperativa. |
| `backend/app/application/use_cases/ingest_and_analyze_fdc.py` | 180 | Modificado | Acepta `progress` opcional y verifica cancelación antes/después de IA y antes de `commit()`. |
| `backend/app/application/facades/fdc_ingestion_facade.py` | 31 | Modificado | Propaga `progress` opcional a `IngestAndAnalyzeFdcUseCase`. |
| `backend/app/infrastructure/adapters/v2_sse_stream_adapter.py` | 210 | Creado | `BoundedSseProgressEmitter`, `format_sse_frame` y `stream_fdc_analysis_events`. |
| `backend/app/presentation/api/v2/routers/aura_v2_fdc_router.py` | 90 | Creado | Endpoint `POST /api/v2/aura/fdc/upload-stream` con validaciones previas al stream. |
| `backend/app/presentation/app_factory.py` | 41 | Modificado | Registra `aura_v2_fdc_router` bajo `/api/v2`. |
| `backend/app/core/settings.py` | 122 | Modificado | Añade `V2_ANALYSIS_STREAM_TIMEOUT_SECONDS` (`90.0 s`). |
| `backend/tests/integration/test_aura_v2_fdc_sse.py` | 279 | Creado | 6 pruebas integrales multi-escenario incluyendo servidor HTTP local real con `uvicorn`. |

## 3. Contrato del endpoint `POST /api/v2/aura/fdc/upload-stream`
- **Entrada (`multipart/form-data`):** `file` (`.pdf` o `.docx`, `≤ FDC_MAX_UPLOAD_MB`), `fdc_type="FDC_125"`, `academic_program` (opcional).
- **Errores previos al stream (JSON HTTP):** `422 FDC_UNSUPPORTED_TYPE` (formato ≠ `FDC_125`), `415 FDC_UNSUPPORTED_FORMAT` (extensión inválida), `422 FDC_EMPTY_FILE` (`0` bytes), `413 FDC_FILE_TOO_LARGE`.
- **Respuesta progresiva (`200 OK`, `Content-Type: text/event-stream`):** cabeceras `Cache-Control: no-cache, no-store`, `Connection: keep-alive`, `X-Accel-Buffering: no`.
- **Eventos reales emitidos (sin temporizadores ni porcentajes falsos):** `document_received` → `validation_started` → `extraction_started` → `extraction_completed` → `validation_completed` → `analysis_started` → `analysis_completed` *(o `analysis_error` terminal)*.
- **No se emitieron sub-etapas artificiales de objetivos/metodología** porque el pipeline actual ejecuta el análisis estructurado de Gemini en una sola llamada atómica.

### Ejemplo real de eventos SSE
```text
id: a1b2c3d4e5f6-1
event: document_received
data: {"analysis_id":"a1b2c3d4e5f6","event_id":"a1b2c3d4e5f6-1","event":"document_received","seq":1,"timestamp":"2026-12-21T20:32:01+00:00","message_code":"FDC_DOCUMENT_RECEIVED","data":{"fdc_type":"FDC_125","file_size_bytes":1420}}

id: a1b2c3d4e5f6-7
event: analysis_completed
data: {"analysis_id":"a1b2c3d4e5f6","event_id":"a1b2c3d4e5f6-7","event":"analysis_completed","seq":7,"timestamp":"2026-12-21T20:32:02+00:00","message_code":"FDC_ANALYSIS_COMPLETED","data":{"document_id":"<uuid>","project_id":"<uuid>","fdc_type":"FDC_125","coherence_level":"ALTA","gaps_count":3,"analysis_latency_ms":42,"reusable_analysis_endpoint":"/api/v1/fdc/<uuid>"}}
```

## 4. Resultados de pruebas y evidencia de recepción progresiva
- **Suite SSE (`pytest backend/tests/integration/test_aura_v2_fdc_sse.py -v` con acceso loopback):** **`6/6 passed in 3.11s`**:
  - PDF válido, DOCX válido, orden estricto `seq 1..7`, IDs únicos y reutilización via `GET /api/v1/fdc/{document_id}` con `len(analyzer.analyze_calls) == 1`.
  - Errores previos al stream (`422` vacío, `415` extensión, `422` `FDC_124`, `413` tamaño excedido).
  - Errores dentro del stream (`FDC_CORRUPTED_FILE`, `AI_PROVIDER_UNAVAILABLE`, `V2_ANALYSIS_TIMEOUT`) con único evento terminal.
  - Desconexión cooperativa y dos streams simultáneos aislados (`analysis_id` y `document_id` distintos).
- **Evidencia de progresión real:** En `test_live_http_server_delivers_sse_events_progressively_before_analysis_finishes`, un servidor `uvicorn` real en `127.0.0.1:18089` con analizador retenido por `threading.Event` entregó los 6 eventos previos (`document_received` … `analysis_started`) a través de `httpx.AsyncClient.stream()` **antes** de liberar la ejecución de `analyze()`, y recién tras liberarla envió `analysis_completed`.
- **Regresión V0/V1 (`pytest backend/tests -q` dentro del sandbox):** `133/134` aprobadas (`1` fallo exclusivo por proxy del sandbox devolviendo `400` a `127.0.0.1:18089`; dicha prueba aprueba `6/6` al permitir loopback). **0 regresiones en V0 y V1.**

## 5. Estrategia de reutilización del resultado
- El análisis M1 se ejecuta **una sola vez** y se persiste en SQLAlchemy (`projects`, `fdc_documents`, `fdc_analyses`).
- `analysis_completed` entrega `document_id`, `project_id` y `reusable_analysis_endpoint: "/api/v1/fdc/{document_id}"`, permitiendo que Fase 4.2B recupere título/autores y Fase 5 cree la sesión de sustentación sin reanalizar el documento ni consumir cuota adicional de Gemini.

## 6. Riesgos y limitaciones
- **Operaciones externas no cancelables instantáneamente:** Las llamadas HTTP síncronas dentro de `google-genai` o `pypdf` ya iniciadas en el hilo trabajador no pueden matarse abruptamente; la cancelación cooperativa evita pasos posteriores y el `commit()` en BD.
- **Archivo guardado en disco si se cancela tras `storage.save()`:** No se crea registro huérfano en BD; la limpieza diferida de archivos temporales sin registro puede añadirse si crece el almacenamiento.

## 7. Contrato para consumo frontend (Fase 4.2B)
- Enviar `POST /api/v2/aura/fdc/upload-stream` con `fetch`, `FormData` (`file`, `fdc_type="FDC_125"`) y `signal: abortController.signal`.
- Si `!response.ok` (errores previos al stream `413`/`415`/`422`), parsear JSON `{ detail, code }`.
- Si `response.ok` (`text/event-stream`), leer `response.body.getReader()` incrementalmente con `TextDecoder("utf-8", { stream: true })`, acumular buffer hasta `\n\n` (tolerando fragmentos arbitrarios), extraer `event:`/`data:`, parsear JSON y disparar los guiones autorizados (`ANALYSIS_STARTED`, `ANALYSIS_REVIEWING_OBJECTIVES`/`METHODOLOGY`, `ANALYSIS_COMPLETED_WITH_METADATA`) solo según eventos reales recibidos.
- **Recomendación para Fase 4.2B:** Conectar el lector SSE incremental en `auraV2ApiClient.ts`, hidratar metadatos desde `GET /api/v1/fdc/{document_id}` al llegar `analysis_completed`, cancelar locuciones intermedias con `AbortController` y preparar la transición hacia Etapa 4 (confirmación).
