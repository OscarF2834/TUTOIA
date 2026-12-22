"""Operaciones atómicas de reserva, heartbeat y finalización de turnos V2 en SQLAlchemy."""
from dataclasses import asdict
from datetime import datetime
from uuid import UUID

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.defense_session import DefenseSession, DefenseTurn
from app.infrastructure.db.models.defense_session_model import DefenseSessionModel
from app.infrastructure.db.models.defense_turn_model import DefenseTurnModel
from app.infrastructure.db.repositories.sqlalchemy_defense_mappers import build_turn_model


def claim_v2_turn_evaluation(
    db: Session,
    session_id: UUID,
    expected_question_index: int,
    expected_is_follow_up: bool,
    lock_token: str,
    locked_at: datetime,
) -> str | None:
    """Valida identidad exacta de pregunta/contrapregunta y adquiere reserva con token."""
    model = (
        db.query(DefenseSessionModel)
        .filter(
            DefenseSessionModel.id == session_id,
            DefenseSessionModel.experience_version == "v2",
            DefenseSessionModel.current_question_index == expected_question_index,
            DefenseSessionModel.state.in_(
                (
                    DefenseStateStatus.AURA_SPEAKING.value,
                    DefenseStateStatus.LISTENING_STUDENT.value,
                )
            ),
        )
        .first()
    )
    if model is None:
        return None
    planned = model.planned_questions or []
    if not 0 <= expected_question_index < len(planned):
        return None

    current_q = planned[expected_question_index]
    has_pending_follow_up = bool(current_q.get("pending_follow_up_text"))
    q_turns = (
        db.query(DefenseTurnModel.is_follow_up)
        .filter(
            DefenseTurnModel.session_id == session_id,
            DefenseTurnModel.question_index == expected_question_index,
        )
        .all()
    )
    if not expected_is_follow_up:
        if has_pending_follow_up or any(not bool(row[0]) for row in q_turns):
            return None
    else:
        follow_up_count = sum(1 for row in q_turns if bool(row[0]))
        if not has_pending_follow_up or follow_up_count >= model.max_follow_ups_per_question:
            return None

    prev_state = str(model.state)
    updated = (
        db.query(DefenseSessionModel)
        .filter(
            DefenseSessionModel.id == session_id,
            DefenseSessionModel.experience_version == "v2",
            DefenseSessionModel.current_question_index == expected_question_index,
            DefenseSessionModel.state == prev_state,
        )
        .update(
            {
                "state": DefenseStateStatus.EVALUATING_TURN.value,
                "evaluating_lock_token": lock_token,
                "evaluating_lock_heartbeat_at": locked_at,
                "evaluating_previous_state": prev_state,
            },
            synchronize_session=False,
        )
    )
    return prev_state if updated and updated > 0 else None


def release_stale_v2_turn_claim(
    db: Session,
    session_id: UUID,
    stale_before: datetime,
) -> bool:
    """Libera atómicamente una reserva en EVALUATING_TURN cuyo heartbeat expiró."""
    row = (
        db.query(DefenseSessionModel.evaluating_previous_state)
        .filter(
            DefenseSessionModel.id == session_id,
            DefenseSessionModel.experience_version == "v2",
            DefenseSessionModel.state == DefenseStateStatus.EVALUATING_TURN.value,
        )
        .first()
    )
    if row is None:
        return False
    restore_state = str(row[0] or DefenseStateStatus.LISTENING_STUDENT.value)
    updated = (
        db.query(DefenseSessionModel)
        .filter(
            DefenseSessionModel.id == session_id,
            DefenseSessionModel.experience_version == "v2",
            DefenseSessionModel.state == DefenseStateStatus.EVALUATING_TURN.value,
            or_(
                DefenseSessionModel.evaluating_lock_heartbeat_at.is_(None),
                DefenseSessionModel.evaluating_lock_heartbeat_at <= stale_before,
            ),
        )
        .update(
            {
                "state": restore_state,
                "evaluating_lock_token": None,
                "evaluating_lock_heartbeat_at": None,
                "evaluating_previous_state": None,
            },
            synchronize_session=False,
        )
    )
    return bool(updated and updated > 0)


def touch_v2_turn_lock(
    db: Session,
    session_id: UUID,
    lock_token: str,
    refreshed_at: datetime,
) -> bool:
    """Renueva el heartbeat de la reserva solo si el token sigue siendo propietario."""
    updated = (
        db.query(DefenseSessionModel)
        .filter(
            DefenseSessionModel.id == session_id,
            DefenseSessionModel.experience_version == "v2",
            DefenseSessionModel.state == DefenseStateStatus.EVALUATING_TURN.value,
            DefenseSessionModel.evaluating_lock_token == lock_token,
        )
        .update({"evaluating_lock_heartbeat_at": refreshed_at}, synchronize_session=False)
    )
    return bool(updated and updated > 0)


def finalize_v2_turn_evaluation(
    db: Session,
    defense_session: DefenseSession,
    turn: DefenseTurn,
    lock_token: str,
) -> bool:
    """Actualiza la sesión verificando token ANTES de insertar el turno (anti-escritura tardía)."""
    summary_dict = asdict(defense_session.final_summary) if defense_session.final_summary else None
    updated = (
        db.query(DefenseSessionModel)
        .filter(
            DefenseSessionModel.id == defense_session.id,
            DefenseSessionModel.experience_version == "v2",
            DefenseSessionModel.state == DefenseStateStatus.EVALUATING_TURN.value,
            DefenseSessionModel.evaluating_lock_token == lock_token,
        )
        .update(
            {
                "state": defense_session.state.value,
                "current_question_index": defense_session.current_question_index,
                "planned_questions": [asdict(q) for q in defense_session.planned_questions],
                "overall_score": defense_session.overall_score,
                "final_summary": summary_dict,
                "completed_at": defense_session.completed_at,
                "evaluating_lock_token": None,
                "evaluating_lock_heartbeat_at": None,
                "evaluating_previous_state": None,
            },
            synchronize_session=False,
        )
    )
    if not updated or updated <= 0:
        return False
    db.add(build_turn_model(turn))
    db.flush()
    return True


def release_v2_turn_claim(
    db: Session,
    session_id: UUID,
    lock_token: str,
    restore_state: str,
) -> bool:
    """Libera la reserva en EVALUATING_TURN únicamente si el token coincide."""
    updated = (
        db.query(DefenseSessionModel)
        .filter(
            DefenseSessionModel.id == session_id,
            DefenseSessionModel.experience_version == "v2",
            DefenseSessionModel.state == DefenseStateStatus.EVALUATING_TURN.value,
            DefenseSessionModel.evaluating_lock_token == lock_token,
        )
        .update(
            {
                "state": restore_state,
                "evaluating_lock_token": None,
                "evaluating_lock_heartbeat_at": None,
                "evaluating_previous_state": None,
            },
            synchronize_session=False,
        )
    )
    return bool(updated and updated > 0)
