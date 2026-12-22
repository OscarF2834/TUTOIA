"""DTOs de aplicación para evaluación conversacional de turnos en TutoIA V2."""
from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from app.domain.entities.defense_enums import DefenseStateStatus, InputMode, Verdict
from app.domain.entities.defense_session import (
    CriterionScoreDetail,
    DefenseSession,
    DefenseTurn,
    FinalDefenseSummary,
)
from app.domain.entities.rubric import RubricDefinition
from app.application.dto.aura_v2_session_dtos import (
    V2PublicActiveQuestion,
    V2PublicCriterion,
)

V2TurnDecision = Literal["FOLLOW_UP", "NEXT_QUESTION", "COMPLETED"]


@dataclass(frozen=True)
class SubmitV2TurnCommand:
    """Comando para procesar una respuesta textual transcrita en una sesión V2."""

    session_id: UUID
    question_index: int
    is_follow_up: bool
    transcript_text: str
    input_mode: InputMode = InputMode.AUDIO
    idempotency_key: str | None = None


@dataclass(frozen=True)
class V2FinalSummaryView:
    """Resumen consolidado expuesto únicamente al concluir los 3 ejes V2."""

    verdict: Verdict
    criteria_averages: dict[str, float]
    strengths: list[str]
    improvements: list[str]
    closing_message: str
    human_in_the_loop_notice: str


@dataclass(frozen=True)
class V2EvaluatedTurnView:
    """Resultado público de un turno evaluado con los 4 criterios UTS."""

    turn_id: UUID
    turn_number: int
    question_index: int
    is_follow_up: bool
    thematic_axis: str
    aura_question_text: str
    student_transcript: str
    input_mode: InputMode
    weighted_score: float
    criteria: list[CriterionScoreDetail]
    turn_feedback: str
    decision: V2TurnDecision
    latency_ms: int
    created_at: datetime


@dataclass(frozen=True)
class V2TurnSubmissionView:
    """Vista pública segura retornada al procesar un turno en TutoIA V2."""

    session_id: UUID
    state: DefenseStateStatus
    decision: V2TurnDecision
    current_question_index: int
    total_questions: int
    max_follow_ups_per_question: int
    follow_ups_used_on_question: int
    active_question: V2PublicActiveQuestion | None
    evaluation_criteria: list[V2PublicCriterion]
    evaluated_turn: V2EvaluatedTurnView
    overall_score: float | None
    final_summary: V2FinalSummaryView | None
    idempotent_reused: bool
    ai_fallback_used: bool
    evaluation_model_used: str


def resolve_turn_decision(
    session: DefenseSession,
    turn: DefenseTurn,
    all_turns: list[DefenseTurn],
) -> V2TurnDecision:
    """Determina determinísticamente la decisión conversacional de un turno persistido."""
    if turn.needs_follow_up:
        return "FOLLOW_UP"
    is_last_recorded = bool(all_turns) and turn.turn_number == all_turns[-1].turn_number
    if session.state == DefenseStateStatus.COMPLETED and is_last_recorded:
        return "COMPLETED"
    if (
        session.completed_at is not None
        and turn.question_index >= max(0, len(session.planned_questions) - 1)
        and is_last_recorded
    ):
        return "COMPLETED"
    return "NEXT_QUESTION"


def build_v2_turn_submission_view(
    session: DefenseSession,
    turn: DefenseTurn,
    all_turns: list[DefenseTurn],
    rubric: RubricDefinition,
    *,
    idempotent_reused: bool = False,
) -> V2TurnSubmissionView:
    """Proyecta un turno V2 sin exponer preguntas futuras ni criterios internos de respuesta."""
    decision = resolve_turn_decision(session, turn, all_turns)
    active_question: V2PublicActiveQuestion | None = None
    if (
        session.state != DefenseStateStatus.COMPLETED
        and session.planned_questions
        and 0 <= session.current_question_index < len(session.planned_questions)
    ):
        current_q = session.current_question()
        active_question = V2PublicActiveQuestion(
            index=current_q.index,
            thematic_axis=current_q.thematic_axis,
            question_text=session.active_prompt_text(all_turns),
            source_section=current_q.source_section,
            is_follow_up=session.is_current_prompt_follow_up(all_turns),
        )

    final_summary_view: V2FinalSummaryView | None = None
    overall_score: float | None = None
    if session.state == DefenseStateStatus.COMPLETED and session.final_summary is not None:
        fs: FinalDefenseSummary = session.final_summary
        overall_score = session.overall_score
        final_summary_view = V2FinalSummaryView(
            verdict=fs.verdict,
            criteria_averages=dict(fs.criteria_averages),
            strengths=list(fs.strengths),
            improvements=list(fs.improvements),
            closing_message=fs.closing_message,
            human_in_the_loop_notice=fs.human_in_the_loop_notice,
        )

    follow_ups_used = session.follow_up_count_for_current_question(all_turns)
    return V2TurnSubmissionView(
        session_id=session.id,
        state=session.state,
        decision=decision,
        current_question_index=session.current_question_index,
        total_questions=len(session.planned_questions),
        max_follow_ups_per_question=session.max_follow_ups_per_question,
        follow_ups_used_on_question=follow_ups_used,
        active_question=active_question,
        evaluation_criteria=[
            V2PublicCriterion(code=c.code, label=c.label, weight=c.weight)
            for c in rubric.criteria
        ],
        evaluated_turn=V2EvaluatedTurnView(
            turn_id=turn.id,
            turn_number=turn.turn_number,
            question_index=turn.question_index,
            is_follow_up=turn.is_follow_up,
            thematic_axis=turn.thematic_axis,
            aura_question_text=turn.aura_question_text,
            student_transcript=turn.student_transcript,
            input_mode=turn.input_mode,
            weighted_score=turn.rubric_scores.weighted_score,
            criteria=list(turn.rubric_scores.criteria),
            turn_feedback=turn.turn_feedback,
            decision=decision,
            latency_ms=turn.latency_ms,
            created_at=turn.created_at,
        ),
        overall_score=overall_score,
        final_summary=final_summary_view,
        idempotent_reused=idempotent_reused,
        ai_fallback_used=turn.ai_fallback_used,
        evaluation_model_used=turn.evaluation_model_used,
    )
