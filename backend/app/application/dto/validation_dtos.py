"""DTOs de aplicación para historial, evaluación docente y concordancia (Módulo 3B)."""
from dataclasses import dataclass
from uuid import UUID

from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.fdc_document import FdcType
from app.domain.entities.human_evaluation import (
    DefenseHistoryItem,
    EvaluatorRole,
    HumanVerdict,
)


@dataclass(frozen=True)
class ListDefenseHistoryQuery:
    """Parámetros de filtrado y paginación para historial de sustentaciones."""

    fdc_type: FdcType | None = None
    state: DefenseStateStatus | None = None
    q: str | None = None
    limit: int = 50
    offset: int = 0


@dataclass(frozen=True)
class DefenseHistoryPage:
    """Página de resultados del historial de sustentaciones."""

    items: list[DefenseHistoryItem]
    total: int
    limit: int
    offset: int


@dataclass(frozen=True)
class RecordHumanEvaluationCommand:
    """Comando para registrar una valoración paralela de jurado humano."""

    session_id: UUID
    evaluator_name: str
    evaluator_role: EvaluatorRole
    criteria_scores: dict[str, float]
    human_verdict: HumanVerdict
    observations: str = ""


@dataclass(frozen=True)
class ConcordanceCsvExport:
    """Archivo CSV generado con datos de concordancia AURA vs. Jurado Humano."""

    filename: str
    mime_type: str
    content: bytes
