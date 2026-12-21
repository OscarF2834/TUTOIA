"""Caso de uso: registrar evaluación paralela de jurado humano (Human-in-the-Loop)."""
from datetime import datetime, timezone
import math
from uuid import uuid4

from app.application.dto.validation_dtos import RecordHumanEvaluationCommand
from app.application.observers.event_bus import InMemoryEventBus
from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.human_evaluation import HumanJuryEvaluation
from app.domain.entities.rubric import RubricDefinition, compute_weighted_score
from app.domain.events.validation_events import HumanEvaluationRecordedEvent
from app.domain.exceptions.defense_exceptions import (
    DefenseSessionNotCompletedError,
    DefenseSessionNotFoundError,
)
from app.domain.exceptions.validation_exceptions import InvalidHumanEvaluationError
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort
from app.domain.ports.repositories import UnitOfWorkPort
from app.domain.ports.rubric_provider_port import RubricProviderPort
from app.domain.ports.validation_repository_port import HumanEvaluationRepositoryPort


class RecordHumanEvaluationUseCase:
    """Valida contra rúbrica UTS, calcula nota ponderada, persiste y emite evento."""

    def __init__(
        self,
        defense_repo: DefenseSessionRepositoryPort,
        validation_repo: HumanEvaluationRepositoryPort,
        rubric_provider: RubricProviderPort,
        uow: UnitOfWorkPort,
        event_bus: InMemoryEventBus,
    ) -> None:
        self._defense_repo = defense_repo
        self._validation_repo = validation_repo
        self._rubric_provider = rubric_provider
        self._uow = uow
        self._event_bus = event_bus

    def execute(self, cmd: RecordHumanEvaluationCommand) -> HumanJuryEvaluation:
        session = self._defense_repo.get_session(cmd.session_id)
        if session is None or session.experience_version != "v1":
            raise DefenseSessionNotFoundError(
                message=f"No existe la sesión de sustentación '{cmd.session_id}'.",
                context={"session_id": str(cmd.session_id)},
            )
        if session.state != DefenseStateStatus.COMPLETED:
            raise DefenseSessionNotCompletedError(
                message="Solo se puede registrar evaluación docente cuando la sustentación está COMPLETED.",
                context={"session_id": str(cmd.session_id), "state": session.state.value},
            )

        clean_name = cmd.evaluator_name.strip()
        if len(clean_name) < 2:
            raise InvalidHumanEvaluationError(
                message="El nombre del evaluador debe tener al menos 2 caracteres.",
                context={"evaluator_name": cmd.evaluator_name},
            )

        rubric = self._rubric_provider.get_rubric()
        clean_scores = self._validate_criteria_scores(cmd.criteria_scores, rubric)
        weighted_score = compute_weighted_score(clean_scores, rubric)
        now = datetime.now(timezone.utc)

        evaluation = HumanJuryEvaluation(
            id=uuid4(),
            session_id=cmd.session_id,
            evaluator_name=clean_name,
            evaluator_role=cmd.evaluator_role,
            criteria_scores=clean_scores,
            weighted_score=weighted_score,
            human_verdict=cmd.human_verdict,
            observations=cmd.observations.strip(),
            created_at=now,
        )
        try:
            self._validation_repo.add_evaluation(evaluation)
            self._uow.commit()
        except Exception:
            self._uow.rollback()
            raise

        self._event_bus.publish(
            HumanEvaluationRecordedEvent(
                evaluation_id=evaluation.id,
                session_id=evaluation.session_id,
                evaluator_name=evaluation.evaluator_name,
                evaluator_role=evaluation.evaluator_role.value,
                weighted_score=evaluation.weighted_score,
                human_verdict=evaluation.human_verdict.value,
                occurred_at=now,
            )
        )
        return evaluation

    @staticmethod
    def _validate_criteria_scores(
        raw_scores: dict[str, float],
        rubric: RubricDefinition,
    ) -> dict[str, float]:
        expected_codes = {criterion.code for criterion in rubric.criteria}
        provided_codes = set(raw_scores.keys())
        if provided_codes != expected_codes:
            missing = sorted(expected_codes - provided_codes)
            extra = sorted(provided_codes - expected_codes)
            raise InvalidHumanEvaluationError(
                message="Los criterios evaluados deben coincidir exactamente con la rúbrica UTS.",
                context={"missing_criteria": missing, "unexpected_criteria": extra},
            )

        clean_scores: dict[str, float] = {}
        for code in sorted(expected_codes):
            raw_val = raw_scores[code]
            if isinstance(raw_val, bool):
                raise InvalidHumanEvaluationError(
                    message=f"Puntaje inválido para el criterio '{code}'.",
                    context={"criterion": code},
                )
            numeric = float(raw_val)
            if not math.isfinite(numeric) or numeric < 0.0 or numeric > 5.0:
                raise InvalidHumanEvaluationError(
                    message=f"El puntaje del criterio '{code}' debe estar entre 0.0 y 5.0.",
                    context={"criterion": code, "score": numeric},
                )
            clean_scores[code] = round(numeric, 2)
        return clean_scores
