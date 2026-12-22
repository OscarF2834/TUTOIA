"""Mappers ORM <-> Entidades de dominio para sesiones y turnos de sustentación."""
from dataclasses import asdict

from app.domain.entities.defense_enums import (
    DefenseStateStatus,
    InputMode,
    JuryProfile,
    Verdict,
)
from app.domain.entities.defense_session import (
    CriterionScoreDetail,
    DefenseSession,
    DefenseTurn,
    FinalDefenseSummary,
    PlannedQuestion,
    TurnRubricEvaluation,
)
from app.infrastructure.db.models.defense_session_model import DefenseSessionModel
from app.infrastructure.db.models.defense_turn_model import DefenseTurnModel


def map_summary_from_dict(data: dict) -> FinalDefenseSummary:
    """Convierte JSON persistido de resumen final a entidad de dominio."""
    return FinalDefenseSummary(
        verdict=Verdict(data["verdict"]),
        criteria_averages=dict(data["criteria_averages"]),
        strengths=list(data["strengths"]),
        improvements=list(data["improvements"]),
        closing_message=data["closing_message"],
        human_in_the_loop_notice=data["human_in_the_loop_notice"],
    )


def map_session_from_model(model: DefenseSessionModel) -> DefenseSession:
    """Proyecta un DefenseSessionModel ORM a entidad DefenseSession."""
    summary = map_summary_from_dict(model.final_summary) if model.final_summary else None
    return DefenseSession(
        id=model.id,
        fdc_document_id=model.fdc_document_id,
        jury_profile=JuryProfile(model.jury_profile),
        state=DefenseStateStatus(model.state),
        current_question_index=model.current_question_index,
        planned_questions=[PlannedQuestion(**q) for q in model.planned_questions],
        custom_vocabulary=list(model.custom_vocabulary),
        overall_score=model.overall_score,
        final_summary=summary,
        created_at=model.created_at,
        completed_at=model.completed_at,
        experience_version=model.experience_version or "v1",
        max_follow_ups_per_question=model.max_follow_ups_per_question,
        idempotency_key=model.idempotency_key,
        ai_fallback_used=bool(model.ai_fallback_used),
        planning_model_used=model.planning_model_used or "",
        evaluating_lock_token=model.evaluating_lock_token,
        evaluating_lock_heartbeat_at=model.evaluating_lock_heartbeat_at,
        evaluating_previous_state=model.evaluating_previous_state,
    )


def map_turn_from_model(model: DefenseTurnModel) -> DefenseTurn:
    """Proyecta un DefenseTurnModel ORM a entidad DefenseTurn."""
    rubric_data = model.rubric_scores
    evaluation = TurnRubricEvaluation(
        weighted_score=float(rubric_data["weighted_score"]),
        criteria=[CriterionScoreDetail(**c) for c in rubric_data["criteria"]],
        strengths=list(rubric_data.get("strengths") or []),
        improvements=list(rubric_data.get("improvements") or []),
    )
    return DefenseTurn(
        id=model.id,
        session_id=model.session_id,
        turn_number=model.turn_number,
        question_index=model.question_index,
        is_follow_up=model.is_follow_up,
        thematic_axis=model.thematic_axis,
        aura_question_text=model.aura_question_text,
        student_transcript=model.student_transcript,
        input_mode=InputMode(model.input_mode),
        rubric_scores=evaluation,
        turn_feedback=model.turn_feedback,
        needs_follow_up=model.needs_follow_up,
        latency_ms=model.latency_ms,
        created_at=model.created_at,
        idempotency_key=model.idempotency_key,
        ai_fallback_used=bool(model.ai_fallback_used),
        evaluation_model_used=model.evaluation_model_used or "",
    )


def build_turn_model(turn: DefenseTurn) -> DefenseTurnModel:
    """Construye DefenseTurnModel ORM a partir de entidad DefenseTurn."""
    return DefenseTurnModel(
        id=turn.id,
        session_id=turn.session_id,
        turn_number=turn.turn_number,
        question_index=turn.question_index,
        is_follow_up=turn.is_follow_up,
        thematic_axis=turn.thematic_axis,
        aura_question_text=turn.aura_question_text,
        student_transcript=turn.student_transcript,
        input_mode=turn.input_mode.value,
        rubric_scores=asdict(turn.rubric_scores),
        turn_feedback=turn.turn_feedback,
        needs_follow_up=turn.needs_follow_up,
        latency_ms=turn.latency_ms,
        created_at=turn.created_at,
        idempotency_key=turn.idempotency_key,
        ai_fallback_used=turn.ai_fallback_used,
        evaluation_model_used=turn.evaluation_model_used,
    )
