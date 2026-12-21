"""Caso de uso: crear o recuperar idempotentemente una sesión de sustentación V2."""
from datetime import datetime, timezone
import time
from uuid import UUID, uuid4

from sqlalchemy.exc import IntegrityError

from app.application.dto.aura_v2_session_dtos import (
    CreateV2DefenseSessionCommand,
    V2DefenseSessionView,
    build_v2_session_view,
)
from app.application.observers.event_bus import InMemoryEventBus
from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.defense_session import DefenseSession
from app.domain.entities.fdc_document import FdcType
from app.domain.events.defense_events import DefenseSessionCreatedEvent
from app.domain.exceptions.defense_exceptions import InvalidDefenseStateTransitionError
from app.domain.exceptions.fdc_exceptions import (
    AiResponseValidationError,
    FdcDocumentNotFoundError,
    UnsupportedFdcTypeError,
)
from app.domain.factories.jury_strategy_factory import JuryStrategyFactory
from app.domain.ports.aura_v2_ports import V2SessionPlannerPort
from app.domain.ports.defense_ai_ports import DefensePreparationInput
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort
from app.domain.ports.repositories import (
    FdcAnalysisRepositoryPort,
    FdcDocumentRepositoryPort,
    ProjectRepositoryPort,
    UnitOfWorkPort,
)
from app.domain.ports.rubric_provider_port import RubricProviderPort
from app.domain.strategies.aura_v2_defense_policy import (
    V2_MAIN_QUESTION_COUNT,
    V2_THEMATIC_AXES,
)

V2_EXPERIENCE_VERSION = "v2"
_RESERVATION_WAIT_SECONDS = 5.0
_RESERVATION_POLL_INTERVAL_SECONDS = 0.02


class CreateV2DefenseSessionUseCase:
    """Crea una sesión V2 de 3 preguntas con reserva atómica previa a la planificación."""

    def __init__(
        self,
        project_repo: ProjectRepositoryPort,
        document_repo: FdcDocumentRepositoryPort,
        analysis_repo: FdcAnalysisRepositoryPort,
        defense_repo: DefenseSessionRepositoryPort,
        rubric_provider: RubricProviderPort,
        planner_port: V2SessionPlannerPort,
        uow: UnitOfWorkPort,
        event_bus: InMemoryEventBus,
        default_max_follow_ups: int = 1,
    ) -> None:
        self._project_repo = project_repo
        self._document_repo = document_repo
        self._analysis_repo = analysis_repo
        self._defense_repo = defense_repo
        self._rubric_provider = rubric_provider
        self._planner_port = planner_port
        self._uow = uow
        self._event_bus = event_bus
        self._default_max_follow_ups = default_max_follow_ups

    def execute(self, cmd: CreateV2DefenseSessionCommand) -> V2DefenseSessionView:
        """Reserva atómicamente antes de planificar y entrega la sesión lista en AURA_SPEAKING."""
        clean_key = cmd.idempotency_key.strip() if cmd.idempotency_key else None
        rubric = self._rubric_provider.get_rubric()

        existing_view = self._resolve_existing_if_ready(cmd.document_id, clean_key, rubric)
        if existing_view is not None:
            return existing_view

        document = self._document_repo.get(cmd.document_id)
        if document is None:
            raise FdcDocumentNotFoundError(
                message=f"No existe el documento F-DC-125 '{cmd.document_id}'.",
                context={"document_id": str(cmd.document_id)},
            )
        if document.fdc_type != FdcType.FDC_125:
            raise UnsupportedFdcTypeError(
                message="TutoIA V2 solo admite informes finales en formato F-DC-125.",
                context={"document_id": str(cmd.document_id), "fdc_type": document.fdc_type.value},
            )
        project = self._project_repo.get(document.project_id)
        analysis = self._analysis_repo.get_by_document_id(document.id)
        if project is None or analysis is None:
            raise FdcDocumentNotFoundError(
                message=f"El documento F-DC-125 '{cmd.document_id}' no tiene análisis completo.",
                context={"document_id": str(cmd.document_id)},
            )

        strategy = JuryStrategyFactory.create(cmd.jury_profile)
        max_follow_ups = self._default_max_follow_ups if cmd.max_follow_ups_per_question is None else cmd.max_follow_ups_per_question

        # Reserva atómica en BD ANTES de invocar al planificador IA (máximo 2 intentos si el ganador falló).
        session: DefenseSession | None = None
        for _attempt in range(2):
            now = datetime.now(timezone.utc)
            candidate = DefenseSession(
                id=uuid4(),
                fdc_document_id=document.id,
                jury_profile=strategy.profile,
                state=DefenseStateStatus.PREPARING,
                current_question_index=0,
                planned_questions=[],
                custom_vocabulary=[],
                created_at=now,
                experience_version=V2_EXPERIENCE_VERSION,
                max_follow_ups_per_question=max_follow_ups,
                idempotency_key=clean_key,
            )
            try:
                self._defense_repo.add_session(candidate)
                self._uow.commit()
                session = candidate
                break
            except IntegrityError:
                self._uow.rollback()
                winner_view = self._wait_for_concurrent_winner(document.id, clean_key, rubric)
                if winner_view is not None:
                    return winner_view

        if session is None:
            raise InvalidDefenseStateTransitionError(
                message="Existe una inicialización concurrente de sesión V2 en curso; reintenta en unos instantes.",
                context={"document_id": str(document.id)},
            )

        try:
            prep = self._planner_port.generate_v2_session_plan(
                DefensePreparationInput(
                    project=project,
                    fdc_type=document.fdc_type,
                    analysis=analysis,
                    jury_strategy=strategy,
                )
            )
            self._assert_valid_v2_plan(prep.questions, prep.model_used)
            session.mark_questions_ready(prep.questions, prep.custom_vocabulary)
            session.ai_fallback_used = prep.model_used.startswith("heuristic")
            session.planning_model_used = prep.model_used
            self._defense_repo.update_session(session)
            self._uow.commit()
        except Exception:
            self._release_failed_reservation(session.id)
            raise

        self._event_bus.publish(
            DefenseSessionCreatedEvent(
                session_id=session.id,
                fdc_document_id=document.id,
                jury_profile=strategy.profile.value,
                occurred_at=session.created_at,
            )
        )
        return build_v2_session_view(session, [], rubric, idempotent_reused=False)

    def _resolve_existing_if_ready(
        self,
        document_id: UUID,
        clean_key: str | None,
        rubric,
    ) -> V2DefenseSessionView | None:
        if clean_key:
            by_key = self._defense_repo.get_session_by_idempotency_key(clean_key)
            if by_key is not None:
                self._assert_key_matches_target(by_key, document_id, clean_key)
                if by_key.state != DefenseStateStatus.PREPARING:
                    turns = self._defense_repo.list_turns(by_key.id)
                    return build_v2_session_view(by_key, turns, rubric, idempotent_reused=True)
                return self._wait_for_concurrent_winner(document_id, clean_key, rubric)

        active = self._defense_repo.get_active_session_for_document(document_id, V2_EXPERIENCE_VERSION)
        if active is not None:
            if active.state != DefenseStateStatus.PREPARING:
                turns = self._defense_repo.list_turns(active.id)
                return build_v2_session_view(active, turns, rubric, idempotent_reused=True)
            return self._wait_for_concurrent_winner(document_id, clean_key, rubric)
        return None

    def _wait_for_concurrent_winner(
        self,
        document_id: UUID,
        clean_key: str | None,
        rubric,
    ) -> V2DefenseSessionView | None:
        deadline = time.monotonic() + _RESERVATION_WAIT_SECONDS
        while time.monotonic() < deadline:
            self._uow.rollback()
            found = (
                self._defense_repo.get_session_by_idempotency_key(clean_key)
                if clean_key
                else None
            )
            if found is not None:
                self._assert_key_matches_target(found, document_id, clean_key or "")
            else:
                found = self._defense_repo.get_active_session_for_document(
                    document_id,
                    V2_EXPERIENCE_VERSION,
                )
            if found is None:
                return None
            if found.state != DefenseStateStatus.PREPARING and found.planned_questions:
                turns = self._defense_repo.list_turns(found.id)
                return build_v2_session_view(found, turns, rubric, idempotent_reused=True)
            time.sleep(_RESERVATION_POLL_INTERVAL_SECONDS)
        return None

    def _release_failed_reservation(self, session_id: UUID) -> None:
        try:
            self._uow.rollback()
            self._defense_repo.delete_session(session_id)
            self._uow.commit()
        except Exception:
            self._uow.rollback()

    @staticmethod
    def _assert_key_matches_target(
        existing: DefenseSession,
        document_id: UUID,
        clean_key: str,
    ) -> None:
        if existing.experience_version != V2_EXPERIENCE_VERSION or existing.fdc_document_id != document_id:
            raise InvalidDefenseStateTransitionError(
                message="La clave de idempotencia ya fue utilizada para otro documento o versión.",
                context={"idempotency_key": clean_key},
            )

    @staticmethod
    def _assert_valid_v2_plan(questions: list, model_used: str) -> None:
        if len(questions) != V2_MAIN_QUESTION_COUNT:
            raise AiResponseValidationError(
                message=f"El plan V2 debe contener exactamente {V2_MAIN_QUESTION_COUNT} preguntas principales.",
                context={"received": len(questions), "model": model_used},
            )
        if [q.index for q in questions] != [0, 1, 2] or tuple(q.thematic_axis for q in questions) != V2_THEMATIC_AXES:
            raise AiResponseValidationError(
                message="El plan V2 no cumple los índices [0, 1, 2] ni los tres ejes temáticos únicos en orden.",
                context={"model": model_used},
            )
