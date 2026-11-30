"""Excepciones semánticas del dominio de validación docente (Módulo 3B)."""
from typing import Any

from app.domain.exceptions.fdc_exceptions import FdcDomainError


class InvalidHumanEvaluationError(FdcDomainError):
    """Los datos o puntajes de la evaluación humana incumplen la rúbrica UTS."""

    def __init__(self, message: str, context: dict[str, Any] | None = None) -> None:
        super().__init__(
            message=message,
            code="VALIDATION_INVALID_HUMAN_EVALUATION",
            context=context,
        )
