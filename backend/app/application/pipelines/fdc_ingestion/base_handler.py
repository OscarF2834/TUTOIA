"""Clase base abstracta del patrón Chain of Responsibility."""
from abc import ABC, abstractmethod

from app.application.dto.fdc_ingestion_dto import FdcIngestionContext
from app.domain.exceptions.fdc_exceptions import FdcDomainError
from app.domain.ports.analysis_progress_port import AnalysisProgressStage

_HANDLER_ENTER_EVENTS: dict[str, tuple[AnalysisProgressStage, str]] = {
    "SizeIntegrityHandler": (AnalysisProgressStage.VALIDATION_STARTED, "FDC_VALIDATING_FILE"),
    "TextReadabilityHandler": (AnalysisProgressStage.EXTRACTION_STARTED, "FDC_EXTRACTING_TEXT"),
    "GeminiUploadHandler": (AnalysisProgressStage.ANALYSIS_STARTED, "FDC_ANALYZING_DOCUMENT"),
}

_HANDLER_EXIT_EVENTS: dict[str, tuple[AnalysisProgressStage, str]] = {
    "TextReadabilityHandler": (AnalysisProgressStage.EXTRACTION_COMPLETED, "FDC_TEXT_EXTRACTED"),
    "FdcStructureHandler": (AnalysisProgressStage.VALIDATION_COMPLETED, "FDC_STRUCTURE_VALIDATED"),
}


class IngestionHandler(ABC):
    """Eslabón base encadenable para la validación e ingesta FDC."""

    def __init__(self) -> None:
        self._next: IngestionHandler | None = None

    def set_next(self, handler: "IngestionHandler") -> "IngestionHandler":
        """Enlaza el siguiente eslabón y lo retorna para encadenamiento fluido."""
        self._next = handler
        return handler

    def handle(self, ctx: FdcIngestionContext) -> FdcIngestionContext:
        """Ejecuta el eslabón actual emitiendo hitos reales si hay observador."""
        progress = ctx.progress
        if progress is not None and progress.is_cancelled():
            raise FdcDomainError(
                message="Análisis cancelado por desconexión del cliente.",
                code="V2_ANALYSIS_CANCELLED",
            )
        handler_name = type(self).__name__
        if progress is not None and handler_name in _HANDLER_ENTER_EVENTS:
            stage, code = _HANDLER_ENTER_EVENTS[handler_name]
            progress.emit(stage, code)
        self._process(ctx)
        if progress is not None and handler_name in _HANDLER_EXIT_EVENTS:
            stage, code = _HANDLER_EXIT_EVENTS[handler_name]
            progress.emit(stage, code)
        if self._next is not None:
            return self._next.handle(ctx)
        return ctx

    @abstractmethod
    def _process(self, ctx: FdcIngestionContext) -> None:
        """Ejecuta la validación o transformación propia del eslabón."""
