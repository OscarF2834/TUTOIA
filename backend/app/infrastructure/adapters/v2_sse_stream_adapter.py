"""Adaptador SSE desacoplado para transmitir progreso real del pipeline F-DC-125."""
import asyncio
from collections.abc import AsyncGenerator, Awaitable, Callable, Mapping
from datetime import datetime, timezone
import json
import threading
import time
from typing import Any
from uuid import uuid4

from app.application.dto.fdc_ingestion_dto import FdcDocumentView, FdcUploadCommand
from app.core.container import Container
from app.domain.exceptions.fdc_exceptions import FdcDomainError
from app.domain.ports.analysis_progress_port import AnalysisProgressStage

_MAX_QUEUE_ITEMS = 32
_POLL_INTERVAL_SECONDS = 0.05


def format_sse_frame(payload: dict[str, Any]) -> str:
    """Serializa un evento estructurado al formato estándar text/event-stream."""
    event_id = payload["event_id"]
    event_type = payload["event"]
    data_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return f"id: {event_id}\nevent: {event_type}\ndata: {data_json}\n\n"


class BoundedSseProgressEmitter:
    """Implementa AnalysisProgressPort sobre una cola asyncio acotada y segura entre hilos."""

    def __init__(
        self,
        analysis_id: str,
        loop: asyncio.AbstractEventLoop,
        queue: asyncio.Queue[dict[str, Any] | None],
        cancel_event: threading.Event,
    ) -> None:
        self._analysis_id = analysis_id
        self._loop = loop
        self._queue = queue
        self._cancel_event = cancel_event
        self._lock = threading.Lock()
        self._seq = 0
        self._terminal_emitted = False

    def is_cancelled(self) -> bool:
        return self._cancel_event.is_set()

    def emit(
        self,
        stage: AnalysisProgressStage,
        message_code: str,
        data: Mapping[str, object] | None = None,
    ) -> None:
        payload = self.record_event(stage, message_code, data)
        if payload is not None:
            self._enqueue_threadsafe(payload)

    def record_event(
        self,
        stage: AnalysisProgressStage,
        message_code: str,
        data: Mapping[str, object] | None = None,
    ) -> dict[str, Any] | None:
        is_terminal = stage in (
            AnalysisProgressStage.ANALYSIS_COMPLETED,
            AnalysisProgressStage.ANALYSIS_ERROR,
        )
        with self._lock:
            if self._terminal_emitted:
                return None
            self._seq += 1
            if is_terminal:
                self._terminal_emitted = True
            return {
                "analysis_id": self._analysis_id,
                "event_id": f"{self._analysis_id}-{self._seq}",
                "event": stage.value,
                "seq": self._seq,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "message_code": message_code,
                "data": dict(data) if data else {},
            }

    def close_stream(self) -> None:
        self._enqueue_threadsafe(None)

    def _enqueue_threadsafe(self, item: dict[str, Any] | None) -> None:
        def _put() -> None:
            if self._queue.full():
                return
            self._queue.put_nowait(item)

        try:
            self._loop.call_soon_threadsafe(_put)
        except RuntimeError:
            pass


def _build_completed_data(view: FdcDocumentView) -> dict[str, object]:
    """Proyecta únicamente metadatos mínimos no sensibles del análisis persistido."""
    return {
        "document_id": str(view.document.id),
        "project_id": str(view.project.id),
        "fdc_type": view.document.fdc_type.value,
        "coherence_level": view.analysis.overall_coherence_level,
        "gaps_count": len(view.analysis.detected_gaps),
        "analysis_latency_ms": view.analysis.execution_metrics.latency_ms,
        "reusable_analysis_endpoint": f"/api/v1/fdc/{view.document.id}",
    }


def _execute_ingestion_worker(
    container: Container,
    cmd: FdcUploadCommand,
    emitter: BoundedSseProgressEmitter,
) -> None:
    """Ejecuta M1 en hilo dedicado con su propia sesión SQLAlchemy thread-safe."""
    session = container.session_factory()
    try:
        emitter.emit(
            AnalysisProgressStage.DOCUMENT_RECEIVED,
            "FDC_DOCUMENT_RECEIVED",
            {"fdc_type": cmd.fdc_type.value, "file_size_bytes": len(cmd.content)},
        )
        facade = container.fdc_facade(session)
        view = facade.upload(cmd, progress=emitter)
        if not emitter.is_cancelled():
            emitter.emit(
                AnalysisProgressStage.ANALYSIS_COMPLETED,
                "FDC_ANALYSIS_COMPLETED",
                _build_completed_data(view),
            )
    except FdcDomainError as exc:
        if exc.code != "V2_ANALYSIS_CANCELLED" and not emitter.is_cancelled():
            emitter.emit(
                AnalysisProgressStage.ANALYSIS_ERROR,
                exc.code,
                {"error_code": exc.code, "detail": exc.message},
            )
    except Exception:
        if not emitter.is_cancelled():
            emitter.emit(
                AnalysisProgressStage.ANALYSIS_ERROR,
                "V2_ANALYSIS_INTERNAL_ERROR",
                {
                    "error_code": "V2_ANALYSIS_INTERNAL_ERROR",
                    "detail": "Error interno inesperado durante el análisis documental.",
                },
            )
    finally:
        session.close()
        emitter.close_stream()


async def stream_fdc_analysis_events(
    container: Container,
    cmd: FdcUploadCommand,
    is_disconnected: Callable[[], Awaitable[bool]],
    timeout_seconds: float,
) -> AsyncGenerator[str, None]:
    """Generador SSE con timeout estricto, detección de desconexión y limpieza limpia."""
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(maxsize=_MAX_QUEUE_ITEMS)
    cancel_event = threading.Event()
    analysis_id = uuid4().hex[:12]
    emitter = BoundedSseProgressEmitter(analysis_id, loop, queue, cancel_event)

    worker_task = asyncio.create_task(
        asyncio.to_thread(_execute_ingestion_worker, container, cmd, emitter)
    )
    deadline = time.monotonic() + max(0.1, float(timeout_seconds))

    try:
        while True:
            if await is_disconnected():
                cancel_event.set()
                break

            remaining = deadline - time.monotonic()
            if remaining <= 0:
                cancel_event.set()
                timeout_item = emitter.record_event(
                    AnalysisProgressStage.ANALYSIS_ERROR,
                    "V2_ANALYSIS_TIMEOUT",
                    {
                        "error_code": "V2_ANALYSIS_TIMEOUT",
                        "detail": "El análisis documental superó el tiempo máximo de espera.",
                    },
                )
                if timeout_item is not None:
                    yield format_sse_frame(timeout_item)
                    break
                # Otro hilo ya registró el terminal. Su entrega puede seguir
                # pendiente en el bucle. Leer la cola en orden hasta recibirlo.
                remaining = _POLL_INTERVAL_SECONDS

            wait_slice = min(_POLL_INTERVAL_SECONDS, remaining)
            try:
                item = await asyncio.wait_for(queue.get(), timeout=wait_slice)
            except TimeoutError:
                continue

            if item is None:
                break
            yield format_sse_frame(item)
            if item["event"] in (
                AnalysisProgressStage.ANALYSIS_COMPLETED,
                AnalysisProgressStage.ANALYSIS_ERROR,
            ):
                return
    except asyncio.CancelledError:
        cancel_event.set()
        raise
    finally:
        cancel_event.set()
        if not worker_task.done():
            worker_task.add_done_callback(lambda t: t.exception() if not t.cancelled() else None)
