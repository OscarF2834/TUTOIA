"""Repositorio SQLAlchemy 2.0 para sesiones y turnos de sustentación."""
from dataclasses import asdict
from datetime import datetime
from uuid import UUID

from sqlalchemy.orm import Session

from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.defense_session import DefenseSession, DefenseTurn
from app.infrastructure.db.models.defense_session_model import DefenseSessionModel
from app.infrastructure.db.models.defense_turn_model import DefenseTurnModel
from app.infrastructure.db.repositories.sqlalchemy_defense_mappers import (
    build_turn_model,
    map_session_from_model,
    map_turn_from_model,
)


class SqlAlchemyDefenseRepository:
    """Implementa DefenseSessionRepositoryPort sobre SQLAlchemy 2.0."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def add_session(self, defense_session: DefenseSession) -> None:
        summary_dict = asdict(defense_session.final_summary) if defense_session.final_summary else None
        model = DefenseSessionModel(
            id=defense_session.id,
            fdc_document_id=defense_session.fdc_document_id,
            jury_profile=defense_session.jury_profile.value,
            state=defense_session.state.value,
            current_question_index=defense_session.current_question_index,
            planned_questions=[asdict(q) for q in defense_session.planned_questions],
            custom_vocabulary=list(defense_session.custom_vocabulary),
            overall_score=defense_session.overall_score,
            final_summary=summary_dict,
            created_at=defense_session.created_at,
            completed_at=defense_session.completed_at,
            experience_version=defense_session.experience_version,
            max_follow_ups_per_question=defense_session.max_follow_ups_per_question,
            idempotency_key=defense_session.idempotency_key,
            ai_fallback_used=defense_session.ai_fallback_used,
            planning_model_used=defense_session.planning_model_used,
        )
        self._session.add(model)

    def update_session(self, defense_session: DefenseSession) -> None:
        model = self._session.get(DefenseSessionModel, defense_session.id)
        if model is None:
            return
        model.state = defense_session.state.value
        model.current_question_index = defense_session.current_question_index
        model.planned_questions = [asdict(q) for q in defense_session.planned_questions]
        model.custom_vocabulary = list(defense_session.custom_vocabulary)
        model.overall_score = defense_session.overall_score
        model.final_summary = (
            asdict(defense_session.final_summary) if defense_session.final_summary else None
        )
        model.completed_at = defense_session.completed_at
        model.ai_fallback_used = defense_session.ai_fallback_used
        model.planning_model_used = defense_session.planning_model_used

    def delete_session(self, session_id: UUID) -> None:
        model = self._session.get(DefenseSessionModel, session_id)
        if model is not None:
            self._session.delete(model)

    def delete_stale_preparing_session(self, session_id: UUID, stale_before: datetime) -> bool:
        deleted = (
            self._session.query(DefenseSessionModel)
            .filter(
                DefenseSessionModel.id == session_id,
                DefenseSessionModel.experience_version == "v2",
                DefenseSessionModel.state == DefenseStateStatus.PREPARING.value,
                DefenseSessionModel.created_at <= stale_before,
            )
            .delete(synchronize_session=False)
        )
        return bool(deleted and deleted > 0)

    def touch_preparing_reservation(self, session_id: UUID, refreshed_at: datetime) -> bool:
        updated = (
            self._session.query(DefenseSessionModel)
            .filter(
                DefenseSessionModel.id == session_id,
                DefenseSessionModel.experience_version == "v2",
                DefenseSessionModel.state == DefenseStateStatus.PREPARING.value,
            )
            .update({"created_at": refreshed_at}, synchronize_session=False)
        )
        return bool(updated and updated > 0)

    def finalize_preparing_session(self, defense_session: DefenseSession) -> bool:
        updated = (
            self._session.query(DefenseSessionModel)
            .filter(
                DefenseSessionModel.id == defense_session.id,
                DefenseSessionModel.experience_version == "v2",
                DefenseSessionModel.state == DefenseStateStatus.PREPARING.value,
            )
            .update(
                {
                    "state": defense_session.state.value,
                    "current_question_index": defense_session.current_question_index,
                    "planned_questions": [asdict(q) for q in defense_session.planned_questions],
                    "custom_vocabulary": list(defense_session.custom_vocabulary),
                    "ai_fallback_used": defense_session.ai_fallback_used,
                    "planning_model_used": defense_session.planning_model_used,
                },
                synchronize_session=False,
            )
        )
        return bool(updated and updated > 0)

    def claim_session_for_turn_evaluation(
        self,
        session_id: UUID,
        expected_question_index: int,
    ) -> str | None:
        row = (
            self._session.query(DefenseSessionModel.state)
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
        if row is None:
            return None
        prev_state = str(row[0])
        updated = (
            self._session.query(DefenseSessionModel)
            .filter(
                DefenseSessionModel.id == session_id,
                DefenseSessionModel.experience_version == "v2",
                DefenseSessionModel.current_question_index == expected_question_index,
                DefenseSessionModel.state == prev_state,
            )
            .update({"state": DefenseStateStatus.EVALUATING_TURN.value}, synchronize_session=False)
        )
        return prev_state if updated and updated > 0 else None

    def release_turn_evaluation_claim(self, session_id: UUID, restore_state: str) -> None:
        self._session.query(DefenseSessionModel).filter(
            DefenseSessionModel.id == session_id,
            DefenseSessionModel.experience_version == "v2",
            DefenseSessionModel.state == DefenseStateStatus.EVALUATING_TURN.value,
        ).update({"state": restore_state}, synchronize_session=False)

    def get_session(self, session_id: UUID) -> DefenseSession | None:
        model = self._session.get(DefenseSessionModel, session_id)
        return map_session_from_model(model) if model is not None else None

    def get_session_by_idempotency_key(self, idempotency_key: str) -> DefenseSession | None:
        model = (
            self._session.query(DefenseSessionModel)
            .filter(DefenseSessionModel.idempotency_key == idempotency_key)
            .first()
        )
        return map_session_from_model(model) if model is not None else None

    def get_active_session_for_document(
        self,
        fdc_document_id: UUID,
        experience_version: str,
    ) -> DefenseSession | None:
        model = (
            self._session.query(DefenseSessionModel)
            .filter(
                DefenseSessionModel.fdc_document_id == fdc_document_id,
                DefenseSessionModel.experience_version == experience_version,
                DefenseSessionModel.state != DefenseStateStatus.COMPLETED.value,
            )
            .order_by(DefenseSessionModel.created_at.desc())
            .first()
        )
        return map_session_from_model(model) if model is not None else None

    def add_turn(self, turn: DefenseTurn) -> None:
        self._session.add(build_turn_model(turn))

    def list_turns(self, session_id: UUID) -> list[DefenseTurn]:
        models = (
            self._session.query(DefenseTurnModel)
            .filter(DefenseTurnModel.session_id == session_id)
            .order_by(DefenseTurnModel.turn_number.asc())
            .all()
        )
        return [map_turn_from_model(m) for m in models]

    def get_turn_by_idempotency_key(
        self,
        session_id: UUID,
        idempotency_key: str,
    ) -> DefenseTurn | None:
        model = (
            self._session.query(DefenseTurnModel)
            .filter(
                DefenseTurnModel.session_id == session_id,
                DefenseTurnModel.idempotency_key == idempotency_key,
            )
            .first()
        )
        return map_turn_from_model(model) if model is not None else None
