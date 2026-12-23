"""Funciones auxiliares puras para validar puntajes, aplicar decisiones y publicar eventos V2."""
from dataclasses import replace
from datetime import datetime, timezone
import logging
import math
from uuid import uuid4

from app.application.dto.aura_v2_results_dtos import deduplicate_feedback_items
from app.application.dto.aura_v2_turn_dtos import SubmitV2TurnCommand
from app.application.observers.event_bus import InMemoryEventBus
from app.application.use_cases.submit_defense_turn import SubmitDefenseTurnUseCase
from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.defense_session import (
    CriterionScoreDetail,
    DefenseSession,
    DefenseTurn,
    TurnRubricEvaluation,
)
from app.domain.entities.rubric import RubricDefinition, compute_weighted_score
from app.domain.events.defense_events import (
    DefenseSessionCompletedEvent,
    DefenseTurnEvaluatedEvent,
)
from app.domain.exceptions.defense_exceptions import InvalidDefenseStateTransitionError
from app.domain.exceptions.fdc_exceptions import (
    AiProviderUnavailableError,
    AiResponseValidationError,
)
from app.domain.ports.defense_ai_ports import DefenseAiDialogPort, TurnEvaluationInput
from app.domain.strategies.aura_v2_defense_policy import build_v2_defense_closing_message

logger = logging.getLogger("tutoia.v2.turn")


def assert_locked_prompt_matches_command(
    session: DefenseSession,
    previous_turns: list[DefenseTurn],
    cmd: SubmitV2TurnCommand,
) -> None:
    """Revalida bajo reserva la identidad exacta de la pregunta o contrapregunta activa."""
    if not 0 <= cmd.question_index < len(session.planned_questions) or cmd.question_index != session.current_question_index:
        raise InvalidDefenseStateTransitionError(
            message="La pregunta activa cambió antes de iniciar la evaluación.",
            context={"expected": session.current_question_index, "received": cmd.question_index},
        )
    if session.is_current_prompt_follow_up(previous_turns) != cmd.is_follow_up:
        raise InvalidDefenseStateTransitionError(
            message="El indicador de contrapregunta no coincide con la pregunta activa bajo reserva.",
            context={"expected_follow_up": not cmd.is_follow_up, "received": cmd.is_follow_up},
        )
    if not cmd.is_follow_up and any(
        t.question_index == cmd.question_index and not t.is_follow_up for t in previous_turns
    ):
        raise InvalidDefenseStateTransitionError(
            message="Ya existe un turno principal registrado para esta pregunta.",
            context={"session_id": str(session.id), "question_index": cmd.question_index},
        )


def extract_verified_rubric_scores(
    raw_map: dict[str, tuple[float, str]],
    rubric: RubricDefinition,
    model_used: str,
) -> tuple[dict[str, float], list[CriterionScoreDetail]]:
    """Valida que los 4 criterios UTS estén presentes, finitos en [0.0, 5.0] y con justificación."""
    raw_scores: dict[str, float] = {}
    details: list[CriterionScoreDetail] = []
    for crit in rubric.criteria:
        pair = raw_map.get(crit.code)
        if pair is None:
            raise AiResponseValidationError(
                message=f"La evaluación recibida omitió el criterio obligatorio '{crit.code}'.",
                context={"missing_criterion": crit.code, "model": model_used},
            )
        score_val = float(pair[0])
        rationale = (pair[1] or "").strip()
        if not math.isfinite(score_val) or score_val < 0.0 or score_val > 5.0 or not rationale:
            raise AiResponseValidationError(
                message=f"Puntaje o justificación inválida para el criterio '{crit.code}'.",
                context={"criterion": crit.code, "model": model_used},
            )
        rounded = round(score_val, 2)
        raw_scores[crit.code] = rounded
        details.append(
            CriterionScoreDetail(
                code=crit.code,
                label=crit.label,
                weight=crit.weight,
                score=rounded,
                rationale=rationale,
            )
        )
    return raw_scores, details


def build_and_apply_v2_turn_decision(
    *,
    session: DefenseSession,
    previous_turns: list[DefenseTurn],
    project,
    document,
    analysis,
    rubric: RubricDefinition,
    jury_strategy,
    dialog_port: DefenseAiDialogPort,
    clean_transcript: str,
    cmd: SubmitV2TurnCommand,
    clean_key: str | None,
) -> tuple[DefenseTurn, list[DefenseTurn]]:
    """Ejecuta 1 evaluación IA, aplica límites de contrapreguntas V2 y actualiza el estado."""
    question = session.current_question()
    asked_text = session.active_prompt_text(previous_turns)
    # Contar también la contrapregunta actual si el turno responde a una contrapregunta previa.
    follow_ups_consumed = session.follow_up_count_for_current_question(previous_turns) + (
        1 if cmd.is_follow_up else 0
    )
    is_final_allowed_follow_up = follow_ups_consumed >= session.max_follow_ups_per_question
    next_index = session.current_question_index + 1
    next_question = (
        session.planned_questions[next_index]
        if next_index < len(session.planned_questions)
        else None
    )

    eval_result = dialog_port.evaluate_turn(
        TurnEvaluationInput(
            project=project,
            fdc_type=document.fdc_type,
            analysis=analysis,
            rubric=rubric,
            jury_strategy=jury_strategy,
            question=question,
            asked_text=asked_text,
            student_transcript=clean_transcript,
            is_follow_up_turn=cmd.is_follow_up or is_final_allowed_follow_up,
            previous_turns=previous_turns,
            next_planned_question=next_question,
        )
    )
    normalized_model = (eval_result.model_used or "").strip().lower()
    if not normalized_model or normalized_model.startswith("heuristic"):
        raise AiProviderUnavailableError(
            message="El evaluador IA no estuvo disponible; no se registraron calificaciones heurísticas y puedes reintentar.",
            context={"model_used": eval_result.model_used},
        )
    raw_scores, criteria_details = extract_verified_rubric_scores(
        eval_result.criterion_scores,
        rubric,
        eval_result.model_used,
    )
    weighted_score = compute_weighted_score(raw_scores, rubric)

    can_trigger_follow_up = follow_ups_consumed < session.max_follow_ups_per_question
    needs_follow_up = can_trigger_follow_up and jury_strategy.should_trigger_follow_up(
        already_followed_up=False,
        weighted_score=weighted_score,
        ai_recommends_follow_up=eval_result.ai_recommends_follow_up,
        follow_up_text=eval_result.follow_up_question,
    )

    now = datetime.now(timezone.utc)
    turn = DefenseTurn(
        id=uuid4(),
        session_id=session.id,
        turn_number=len(previous_turns) + 1,
        question_index=session.current_question_index,
        is_follow_up=cmd.is_follow_up,
        thematic_axis=question.thematic_axis,
        aura_question_text=asked_text,
        student_transcript=clean_transcript,
        input_mode=cmd.input_mode,
        rubric_scores=TurnRubricEvaluation(
            weighted_score=weighted_score,
            criteria=criteria_details,
            strengths=deduplicate_feedback_items([list(eval_result.strengths)]),
            improvements=deduplicate_feedback_items([list(eval_result.improvements)]),
        ),
        turn_feedback=eval_result.turn_feedback.strip(),
        needs_follow_up=needs_follow_up,
        latency_ms=max(0, int(eval_result.latency_ms)),
        created_at=now,
        idempotency_key=clean_key,
        ai_fallback_used=False,
        evaluation_model_used=eval_result.model_used,
    )
    all_turns = [*previous_turns, turn]

    if needs_follow_up and eval_result.follow_up_question:
        session.advance_with_follow_up(eval_result.follow_up_question.strip())
    elif session.current_question_index + 1 < len(session.planned_questions):
        session.advance_to_next_question(eval_result.transition_message)
    else:
        overall_score, raw_summary = SubmitDefenseTurnUseCase._build_final_summary(
            all_turns,
            eval_result,
            rubric,
            project.formatted_authors_greeting(),
            project.is_team(),
        )
        summary = replace(
            raw_summary,
            strengths=deduplicate_feedback_items(
                [*[t.rubric_scores.strengths for t in all_turns], list(eval_result.strengths)]
            ),
            improvements=deduplicate_feedback_items(
                [*[t.rubric_scores.improvements for t in all_turns], list(eval_result.improvements)]
            ),
            closing_message=build_v2_defense_closing_message(
                verdict=raw_summary.verdict,
                overall_score=overall_score,
                student_name=project.formatted_authors_greeting(),
                is_team=project.is_team(),
            ),
        )
        session.complete(overall_score=overall_score, summary=summary, completed_at=now)
    logger.info(
        "Turno V2 evaluado | session_id=%s | turn=%d | q_idx=%d | is_follow_up=%s | model_used=%s | ai_fallback_used=%s | decision=%s | latency_ms=%d",
        session.id,
        turn.turn_number,
        turn.question_index,
        turn.is_follow_up,
        turn.evaluation_model_used,
        turn.ai_fallback_used,
        "FOLLOW_UP" if needs_follow_up else ("COMPLETED" if session.state == DefenseStateStatus.COMPLETED else "NEXT_QUESTION"),
        turn.latency_ms,
    )
    return turn, all_turns


def publish_v2_turn_events(
    event_bus: InMemoryEventBus,
    session: DefenseSession,
    turn: DefenseTurn,
) -> None:
    """Publica eventos de dominio de turno evaluado y cierre de sesión cuando aplica."""
    event_bus.publish(
        DefenseTurnEvaluatedEvent(
            session_id=session.id,
            turn_number=turn.turn_number,
            question_index=turn.question_index,
            is_follow_up=turn.is_follow_up,
            weighted_score=turn.rubric_scores.weighted_score,
            latency_ms=turn.latency_ms,
            occurred_at=turn.created_at,
        )
    )
    if session.state == DefenseStateStatus.COMPLETED and session.final_summary:
        event_bus.publish(
            DefenseSessionCompletedEvent(
                session_id=session.id,
                overall_score=session.overall_score or 0.0,
                verdict=session.final_summary.verdict.value,
                occurred_at=turn.created_at,
            )
        )
