"""Puerto puro de dominio para notificar progreso real del análisis documental."""
from collections.abc import Mapping
from enum import StrEnum
from typing import Protocol


class AnalysisProgressStage(StrEnum):
    """Etapas reales observables durante la ingesta y análisis FDC."""

    DOCUMENT_RECEIVED = "document_received"
    VALIDATION_STARTED = "validation_started"
    VALIDATION_COMPLETED = "validation_completed"
    EXTRACTION_STARTED = "extraction_started"
    EXTRACTION_COMPLETED = "extraction_completed"
    ANALYSIS_STARTED = "analysis_started"
    ANALYSIS_COMPLETED = "analysis_completed"
    ANALYSIS_ERROR = "analysis_error"


class AnalysisProgressPort(Protocol):
    """Contrato desacoplado de HTTP/SSE para reportar hitos reales y cancelación."""

    def emit(
        self,
        stage: AnalysisProgressStage,
        message_code: str,
        data: Mapping[str, object] | None = None,
    ) -> None:
        """Publica un evento correspondiente a una operación real del pipeline."""

    def is_cancelled(self) -> bool:
        """Indica si el consumidor solicitó cancelación cooperativa."""
