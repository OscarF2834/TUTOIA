"""Esquemas HTTP Pydantic v2 para evaluación conversacional de turnos en TutoIA V2."""
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.application.dto.aura_v2_turn_dtos import V2TurnSubmissionView
from app.presentation.api.v2.schemas.aura_v2_session_http_schemas import (
    V2ActiveQuestionHttpSchema,
    V2EvaluationCriterionHttpSchema,
)


class SubmitV2TurnRequestSchema(BaseModel):
    """Solicitud HTTP para evaluar una respuesta transcrita en V2 (sin reenviar audio)."""

    question_index: int = Field(ge=0, le=2)
    is_follow_up: bool
    transcript_text: str = Field(min_length=1, max_length=8000)
    input_mode: Literal["AUDIO", "TEXT"] = "AUDIO"
    idempotency_key: str | None = Field(default=None, min_length=1, max_length=120)


class V2TurnCriterionScoreHttpSchema(BaseModel):
    """Puntaje y justificación por criterio oficial de la rúbrica UTS."""

    code: str
    label: str
    weight: float
    score: float
    rationale: str


class V2EvaluatedTurnHttpSchema(BaseModel):
    """Vista pública del turno evaluado."""

    turn_id: UUID
    turn_number: int
    question_index: int
    is_follow_up: bool
    thematic_axis: str
    aura_question_text: str
    student_transcript: str
    input_mode: str
    weighted_score: float
    criteria: list[V2TurnCriterionScoreHttpSchema]
    turn_feedback: str
    decision: Literal["FOLLOW_UP", "NEXT_QUESTION", "COMPLETED"]
    latency_ms: int
    created_at: datetime


class V2FinalSummaryHttpSchema(BaseModel):
    """Resumen final consolidado entregado al concluir las 3 preguntas principales."""

    verdict: str
    criteria_averages: dict[str, float]
    strengths: list[str]
    improvements: list[str]
    closing_message: str
    human_in_the_loop_notice: str


class V2TurnSubmissionResponseSchema(BaseModel):
    """Respuesta pública segura del procesamiento conversacional de un turno V2."""

    session_id: UUID
    state: str
    decision: Literal["FOLLOW_UP", "NEXT_QUESTION", "COMPLETED"]
    current_question_index: int
    total_questions: int
    max_follow_ups_per_question: int
    follow_ups_used_on_question: int
    active_question: V2ActiveQuestionHttpSchema | None = None
    evaluation_criteria: list[V2EvaluationCriterionHttpSchema]
    evaluated_turn: V2EvaluatedTurnHttpSchema
    overall_score: float | None = None
    final_summary: V2FinalSummaryHttpSchema | None = None
    idempotent_reused: bool = False
    ai_fallback_used: bool = False
    evaluation_model_used: str = ""

    @classmethod
    def from_view(cls, view: V2TurnSubmissionView) -> "V2TurnSubmissionResponseSchema":
        et = view.evaluated_turn
        return cls(
            session_id=view.session_id,
            state=view.state.value,
            decision=view.decision,
            current_question_index=view.current_question_index,
            total_questions=view.total_questions,
            max_follow_ups_per_question=view.max_follow_ups_per_question,
            follow_ups_used_on_question=view.follow_ups_used_on_question,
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
                V2EvaluationCriterionHttpSchema(code=c.code, label=c.label, weight=c.weight)
                for c in view.evaluation_criteria
            ],
            evaluated_turn=V2EvaluatedTurnHttpSchema(
                turn_id=et.turn_id,
                turn_number=et.turn_number,
                question_index=et.question_index,
                is_follow_up=et.is_follow_up,
                thematic_axis=et.thematic_axis,
                aura_question_text=et.aura_question_text,
                student_transcript=et.student_transcript,
                input_mode=et.input_mode.value,
                weighted_score=et.weighted_score,
                criteria=[
                    V2TurnCriterionScoreHttpSchema(
                        code=c.code,
                        label=c.label,
                        weight=c.weight,
                        score=c.score,
                        rationale=c.rationale,
                    )
                    for c in et.criteria
                ],
                turn_feedback=et.turn_feedback,
                decision=et.decision,
                latency_ms=et.latency_ms,
                created_at=et.created_at,
            ),
            overall_score=view.overall_score,
            final_summary=V2FinalSummaryHttpSchema(
                verdict=view.final_summary.verdict.value,
                criteria_averages=view.final_summary.criteria_averages,
                strengths=view.final_summary.strengths,
                improvements=view.final_summary.improvements,
                closing_message=view.final_summary.closing_message,
                human_in_the_loop_notice=view.final_summary.human_in_the_loop_notice,
            )
            if view.final_summary is not None
            else None,
            idempotent_reused=view.idempotent_reused,
            ai_fallback_used=view.ai_fallback_used,
            evaluation_model_used=view.evaluation_model_used,
        )
