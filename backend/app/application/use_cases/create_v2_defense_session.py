"""Caso de uso: crear o recuperar idempotentemente una sesión de sustentación V2."""
from datetime import datetime, timezone
from uuid import uuid4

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
from app.domain.strategies.aura_v2_defense_policy import V2_MAIN_QUESTION_COUNT

V2_EXPERIENCE_VERSION = "v2"


class CreateV2DefenseSessionUseCase:
    """Crea una sesión V2 de 3 preguntas sobre un F-DC-125 ya analizado, con idempotencia."""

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
        """Crea sesión V2 en AURA_SPEAKING o devuelve sesión existente idempotente."""
        clean_key = cmd.idempotency_key.strip() if cmd.idempotency_key else None
        rubric = self._rubric_provider.get_rubric()

        if clean_key:
            existing_by_key = self._defense_repo.get_session_by_idempotency_key(clean_key)
            if existing_by_key is not None:
                if (
                    existing_by_key.experience_version != V2_EXPERIENCE_VERSION
                    or existing_by_key.fdc_document_id != cmd.document_id
                ):
                    raise InvalidDefenseStateTransitionError(
                        message="La clave de idempotencia ya fue utilizada para otro documento o versión.",
                        context={"idempotency_key": clean_key},
                    )
                turns = self._defense_repo.list_turns(existing_by_key.id)
                return build_v2_session_view(existing_by_key, turns, rubric, idempotent_reused=True)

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

        existing_active = self._defense_repo.get_active_session_for_document(
            document.id,
            V2_EXPERIENCE_VERSION,
        )
        if existing_active is not None:
            turns = self._defense_repo.list_turns(existing_active.id)
            return build_v2_session_view(existing_active, turns, rubric, idempotent_reused=True)

        strategy = JuryStrategyFactory.create(cmd.jury_profile)
        max_follow_ups = (
            self._default_max_follow_ups
            if cmd.max_follow_ups_per_question is None
            else cmd.max_follow_ups_per_question
        )

        prep = self._planner_port.generate_v2_session_plan(
            DefensePreparationInput(
                project=project,
                fdc_type=document.fdc_type,
                analysis=analysis,
                jury_strategy=strategy,
            )
        )
        if len(prep.questions) != V2_MAIN_QUESTION_COUNT:
            raise AiResponseValidationError(
                message=f"El plan V2 debe contener exactamente {V2_MAIN_QUESTION_COUNT} preguntas principales.",
                context={"received": len(prep.questions), "model": prep.model_used},
            )

        now = datetime.now(timezone.utc)
        session = DefenseSession(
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
        session.mark_questions_ready(prep.questions, prep.custom_vocabulary)

        try:
            self._defense_repo.add_session(session)
            self._uow.commit()
        except IntegrityError:
            self._uow.rollback()
            if clean_key:
                raced = self._defense_repo.get_session_by_idempotency_key(clean_key)
                if raced is not None and raced.experience_version == V2_EXPERIENCE_VERSION:
                    turns = self._defense_repo.list_turns(raced.id)
                    return build_v2_session_view(raced, turns, rubric, idempotent_reused=True)
            raise

        self._event_bus.publish(
            DefenseSessionCreatedEvent(
                session_id=session.id,
                fdc_document_id=document.id,
                jury_profile=strategy.profile.value,
                occurred_at=now,
            )
        )
        return build_v2_session_view(
            session,
            [],
            rubric,
            idempotent_reused=False,
            ai_fallback_used=prep.model_used.startswith("heuristic"),
            planning_model_used=prep.model_used,
        )
