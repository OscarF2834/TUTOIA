"""Entidades y agregados puros de validación docente y concordancia (Módulo 3B)."""
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from app.domain.entities.defense_enums import DefenseStateStatus, JuryProfile
from app.domain.entities.fdc_document import FdcType


class EvaluatorRole(StrEnum):
    """Roles académicos habilitados para registrar evaluación paralela."""

    JURADO_1 = "JURADO_1"
    JURADO_2 = "JURADO_2"
    DIRECTOR = "DIRECTOR"


class HumanVerdict(StrEnum):
    """Veredictos docentes oficiales para evaluación Human-in-the-Loop."""

    APROBADO = "APROBADO"
    APROBADO_CON_OBSERVACIONES = "APROBADO_CON_OBSERVACIONES"
    NO_APROBADO = "NO_APROBADO"


@dataclass(frozen=True)
class HumanJuryEvaluation:
    """Valoración paralela emitida por un jurado humano sobre una sustentación."""

    id: UUID
    session_id: UUID
    evaluator_name: str
    evaluator_role: EvaluatorRole
    criteria_scores: dict[str, float]
    weighted_score: float
    human_verdict: HumanVerdict
    observations: str
    created_at: datetime


@dataclass(frozen=True)
class DefenseHistoryItem:
    """Elemento resumido del historial de sustentaciones y su validación docente."""

    session_id: UUID
    fdc_document_id: UUID
    project_id: UUID
    project_title: str
    authors: list[str]
    academic_program: str
    fdc_type: FdcType
    jury_profile: JuryProfile
    state: DefenseStateStatus
    aura_score: float | None
    aura_verdict: str | None
    has_human_evaluation: bool
    human_evaluations_count: int
    human_average_score: float | None
    created_at: datetime
    completed_at: datetime | None


@dataclass(frozen=True)
class PairedSessionRecord:
    """Registro crudo de sesión completada con evaluaciones humanas para cálculo estadístico."""

    session_id: UUID
    fdc_document_id: UUID
    project_title: str
    fdc_type: FdcType
    state: DefenseStateStatus
    evaluated_at: datetime
    aura_score: float | None
    aura_verdict: str | None
    aura_criteria: dict[str, float]
    human_evaluations: list[HumanJuryEvaluation]


@dataclass(frozen=True)
class CriterionConcordance:
    """Comparativa estadística AURA vs. Jurado Humano por criterio de rúbrica."""

    code: str
    label: str
    weight: float
    mean_aura_score: float
    mean_human_score: float
    mae: float
    mean_bias: float


@dataclass(frozen=True)
class SessionConcordancePair:
    """Par consolidado AURA vs. promedio humano de una sesión completada."""

    session_id: UUID
    fdc_document_id: UUID
    project_title: str
    fdc_type: FdcType
    evaluated_at: datetime
    human_evaluations_count: int
    aura_score: float
    human_score: float
    score_diff: float
    aura_verdict: str
    human_verdict: str
    verdict_agreement: bool
    aura_criteria: dict[str, float]
    human_criteria: dict[str, float]


@dataclass(frozen=True)
class ConcordanceReport:
    """Reporte estadístico consolidado de concordancia AURA vs. Jurado Humano."""

    paired_sessions_count: int
    mean_aura_score: float | None
    mean_human_score: float | None
    mae: float | None
    rmse: float | None
    mean_bias: float | None
    pearson_r: float | None
    verdict_agreement_rate: float | None
    criteria_comparison: list[CriterionConcordance]
    session_pairs: list[SessionConcordancePair]
