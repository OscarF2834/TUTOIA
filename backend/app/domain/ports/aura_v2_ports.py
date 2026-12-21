"""Puertos del dominio exclusivos para salvaguardas y planificación de TutoIA V2."""
from typing import Protocol

from app.domain.ports.defense_ai_ports import (
    DefensePreparationInput,
    DefensePreparationResult,
)


class V2RateLimiterPort(Protocol):
    """Puerto para control acotado de tasa de solicitudes en endpoints V2."""

    def check_and_record(self, client_key: str) -> None:
        """Verifica cuota disponible para la clave dada o lanza excepción de dominio."""


class V2SessionPlannerPort(Protocol):
    """Puerto de planificación estructurada exclusiva V2 (exactamente 3 preguntas F-DC-125)."""

    def generate_v2_session_plan(
        self,
        payload: DefensePreparationInput,
    ) -> DefensePreparationResult:
        """Genera 3 preguntas principales contextualizadas y vocabulario técnico en una operación."""
