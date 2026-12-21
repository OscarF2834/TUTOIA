"""Excepciones semánticas del dominio conversacional TutoIA V2."""
from typing import Any

from app.domain.exceptions.fdc_exceptions import FdcDomainError


class UnsupportedV2ScriptError(FdcDomainError):
    """El identificador de guion solicitado no existe en el catálogo autorizado de V2."""

    def __init__(self, message: str, context: dict[str, Any] | None = None) -> None:
        super().__init__(message=message, code="V2_UNSUPPORTED_SCRIPT", context=context)


class InvalidV2ScriptParamsError(FdcDomainError):
    """Los parámetros dinámicos del guion V2 incumplen las reglas de validación."""

    def __init__(self, message: str, context: dict[str, Any] | None = None) -> None:
        super().__init__(message=message, code="V2_INVALID_SCRIPT_PARAMS", context=context)


class V2SpeechRateLimitExceededError(FdcDomainError):
    """Se superó el límite permitido de solicitudes de síntesis de voz en V2."""

    def __init__(self, message: str, context: dict[str, Any] | None = None) -> None:
        super().__init__(message=message, code="V2_SPEECH_RATE_LIMIT_EXCEEDED", context=context)


class V2SpeechTimeoutError(FdcDomainError):
    """La síntesis de voz en V2 superó el tiempo máximo de espera configurado."""

    def __init__(self, message: str, context: dict[str, Any] | None = None) -> None:
        super().__init__(message=message, code="V2_SPEECH_TIMEOUT", context=context)
