"""Esquemas HTTP Pydantic v2 para resultados finales consolidados de TutoIA V2."""
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel

from app.application.dto.aura_v2_results_dtos import V2DefenseResultsView


class V2ResultCriterionHttpSchema(BaseModel):
    """Resultado consolidado por criterio oficial de la rúbrica institucional UTS."""

    code: str
    label: str
    weight: float
    average_score: float


class V2DefenseResultsResponseSchema(BaseModel):
    """Respuesta de solo lectura para GET /api/v2/aura/sessions/{session_id}/results."""

    session_id: UUID
    document_id: UUID
    state: str
    jury_profile: str
    total_questions: int
    total_turns_evaluated: int
    overall_score: float
    verdict: str
    criteria: list[V2ResultCriterionHttpSchema]
    criteria_averages: dict[str, float]
    strengths: list[str]
    improvements: list[str]
    closing_message: str
    human_in_the_loop_notice: str
    completed_at: datetime | None

    @classmethod
    def from_view(cls, view: V2DefenseResultsView) -> "V2DefenseResultsResponseSchema":
        return cls(
            session_id=view.session_id,
            document_id=view.document_id,
            state=view.state.value,
            jury_profile=view.jury_profile.value,
            total_questions=view.total_questions,
            total_turns_evaluated=view.total_turns_evaluated,
            overall_score=view.overall_score,
            verdict=view.verdict.value,
            criteria=[
                V2ResultCriterionHttpSchema(
                    code=c.code,
                    label=c.label,
                    weight=c.weight,
                    average_score=c.average_score,
                )
                for c in view.criteria
            ],
            criteria_averages=dict(view.criteria_averages),
            strengths=list(view.strengths),
            improvements=list(view.improvements),
            closing_message=view.closing_message,
            human_in_the_loop_notice=view.human_in_the_loop_notice,
            completed_at=view.completed_at,
        )
