"""Esquemas HTTP Pydantic v2 para sesiones de sustentación de TutoIA V2."""
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.application.dto.aura_v2_session_dtos import V2DefenseSessionView


class CreateV2DefenseSessionRequestSchema(BaseModel):
    """Solicitud HTTP para crear o recuperar una sesión de sustentación V2."""

    document_id: UUID
    jury_profile: Literal["ESTANDAR_UTS", "TECNICO_RIGUROSO"] = "ESTANDAR_UTS"
    max_follow_ups_per_question: int | None = Field(default=None, ge=0, le=3)
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=120)


class V2ActiveQuestionHttpSchema(BaseModel):
    """Pregunta activa expuesta al cliente (sin revelar preguntas futuras ni foco interno)."""

    index: int
    thematic_axis: str
    question_text: str
    source_section: str
    is_follow_up: bool


class V2EvaluationCriterionHttpSchema(BaseModel):
    """Criterio oficial de la rúbrica institucional UTS preservado en V2."""

    code: str
    label: str
    weight: float


class V2DefenseSessionResponseSchema(BaseModel):
    """Respuesta pública segura de una sesión de sustentación V2."""

    session_id: UUID
    document_id: UUID
    experience_version: str
    jury_profile: str
    state: str
    current_question_index: int
    total_questions: int
    max_follow_ups_per_question: int
    active_question: V2ActiveQuestionHttpSchema | None = None
    evaluation_criteria: list[V2EvaluationCriterionHttpSchema]
    custom_vocabulary: list[str]
    idempotent_reused: bool = False
    ai_fallback_used: bool = False
    planning_model_used: str = ""
    created_at: datetime
    completed_at: datetime | None = None

    @classmethod
    def from_view(cls, view: V2DefenseSessionView) -> "V2DefenseSessionResponseSchema":
        return cls(
            session_id=view.session_id,
            document_id=view.document_id,
            experience_version=view.experience_version,
            jury_profile=view.jury_profile.value,
            state=view.state.value,
            current_question_index=view.current_question_index,
            total_questions=view.total_questions,
            max_follow_ups_per_question=view.max_follow_ups_per_question,
            active_question=V2ActiveQuestionHttpSchema(
                index=view.active_question.index,
                thematic_axis=view.active_question.thematic_axis,
                question_text=view.active_question.question_text,
                source_section=view.active_question.source_section,
                is_follow_up=view.active_question.is_follow_up,
            )
            if view.active_question is not None
            else None,
            evaluation_criteria=[
                V2EvaluationCriterionHttpSchema(
                    code=c.code,
                    label=c.label,
                    weight=c.weight,
                )
                for c in view.evaluation_criteria
            ],
            custom_vocabulary=view.custom_vocabulary,
            idempotent_reused=view.idempotent_reused,
            ai_fallback_used=view.ai_fallback_used,
            planning_model_used=view.planning_model_used,
            created_at=view.created_at,
            completed_at=view.completed_at,
        )
