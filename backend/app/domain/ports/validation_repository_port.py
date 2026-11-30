"""Puerto de persistencia para historial, evaluaciones humanas y concordancia (Módulo 3B)."""
from typing import Protocol
from uuid import UUID

from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.fdc_document import FdcType
from app.domain.entities.human_evaluation import (
    DefenseHistoryItem,
    HumanJuryEvaluation,
    PairedSessionRecord,
)


class HumanEvaluationRepositoryPort(Protocol):
    """Contrato de persistencia y consulta para validación docente y concordancia."""

    def add_evaluation(self, evaluation: HumanJuryEvaluation) -> None:
        """Registra una evaluación humana asociada a una sesión de sustentación."""

    def list_evaluations_by_session(self, session_id: UUID) -> list[HumanJuryEvaluation]:
        """Lista las evaluaciones humanas de una sesión ordenadas por creación."""

    def list_defense_history(
        self,
        *,
        fdc_type: FdcType | None = None,
        state: DefenseStateStatus | None = None,
        q: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[DefenseHistoryItem], int]:
        """Lista historial paginado de sustentaciones con resumen de evaluación docente."""

    def list_completed_sessions_with_human_evaluations(
        self,
        *,
        fdc_type: FdcType | None = None,
    ) -> list[PairedSessionRecord]:
        """Retorna sesiones completadas con al menos una evaluación humana."""
