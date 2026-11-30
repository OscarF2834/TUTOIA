"""Eventos de dominio del Módulo 3B (evaluación docente Human-in-the-Loop)."""
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


@dataclass(frozen=True)
class HumanEvaluationRecordedEvent:
    """Emitido cuando un jurado docente registra una valoración paralela."""

    evaluation_id: UUID
    session_id: UUID
    evaluator_name: str
    evaluator_role: str
    weighted_score: float
    human_verdict: str
    occurred_at: datetime
