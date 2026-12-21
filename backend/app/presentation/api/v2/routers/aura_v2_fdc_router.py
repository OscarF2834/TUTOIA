"""Router HTTP SSE independiente para análisis F-DC-125 en TutoIA V2."""
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse

from app.application.dto.fdc_ingestion_dto import FdcUploadCommand
from app.core.container import Container
from app.domain.entities.fdc_document import FdcType
from app.infrastructure.adapters.v2_sse_stream_adapter import stream_fdc_analysis_events
from app.presentation.api.dependencies import get_container

router = APIRouter(prefix="/aura/fdc", tags=["TutoIA V2 · Análisis F-DC-125 SSE"])

_ALLOWED_EXTENSIONS = frozenset({".pdf", ".docx"})


def _pre_stream_error(status_code: int, code: str, detail: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"detail": detail, "code": code, "context": {}},
    )


@router.post(
    "/upload-stream",
    summary="Analizar F-DC-125 reutilizando Módulo 1 con progreso real SSE",
    responses={
        200: {"description": "Flujo Server-Sent Events (text/event-stream)."},
        413: {"description": "Archivo excede tamaño máximo permitido (error previo al stream)."},
        415: {"description": "Extensión no soportada (error previo al stream)."},
        422: {"description": "Archivo vacío o formato distinto de F-DC-125."},
    },
)
async def upload_fdc_125_stream(
    request: Request,
    file: UploadFile = File(...),
    fdc_type: str = Form("FDC_125"),
    academic_program: str | None = Form(None),
    container: Container = Depends(get_container),
):
    """Valida condiciones previas al stream y transmite hitos reales del pipeline M1."""
    if fdc_type.strip().upper() != FdcType.FDC_125.value:
        return _pre_stream_error(
            422,
            "FDC_UNSUPPORTED_TYPE",
            "TutoIA V2 admite exclusivamente el formato institucional F-DC-125.",
        )

    safe_name = Path(file.filename or "documento").name
    extension = Path(safe_name).suffix.lower()
    if extension not in _ALLOWED_EXTENSIONS:
        return _pre_stream_error(
            415,
            "FDC_UNSUPPORTED_FORMAT",
            "Formato no admitido. Seleccione un documento PDF (.pdf) o Word (.docx).",
        )

    max_bytes = container.settings.fdc_max_upload_bytes
    content = await file.read(max_bytes + 1)
    if len(content) == 0:
        return _pre_stream_error(422, "FDC_EMPTY_FILE", "El archivo cargado está vacío (0 bytes).")
    if len(content) > max_bytes:
        return _pre_stream_error(
            413,
            "FDC_FILE_TOO_LARGE",
            f"El archivo supera el límite máximo permitido de {container.settings.FDC_MAX_UPLOAD_MB} MB.",
        )

    cmd = FdcUploadCommand(
        filename=safe_name,
        content=content,
        fdc_type=FdcType.FDC_125,
        academic_program=academic_program,
    )
    event_stream = stream_fdc_analysis_events(
        container=container,
        cmd=cmd,
        is_disconnected=request.is_disconnected,
        timeout_seconds=container.settings.V2_ANALYSIS_STREAM_TIMEOUT_SECONDS,
    )
    return StreamingResponse(
        event_stream,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
