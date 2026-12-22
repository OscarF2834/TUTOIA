"""Caso de uso: evaluar conversacionalmente una respuesta textual V2 (sin re-transcribir)."""
import time
from uuid import UUID

from sqlalchemy.exc import IntegrityError

from app.application.dto.aura_v2_turn_dtos import (
    SubmitV2TurnCommand,
    V2TurnSubmissionView,
    build_v2_turn_submission_view,
)
from app.application.observers.event_bus import InMemoryEventBus
from app.application.use_cases.v2_turn_evaluation_helpers import (
    build_and_apply_v2_turn_decision,
    publish_v2_turn_events,
)
from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.defense_session import DefenseSession
from app.domain.entities.rubric import RubricDefinition
from app.domain.exceptions.defense_exceptions import (
    DefenseSessionNotFoundError,
    InvalidDefenseStateTransitionError,
    TranscriptTooShortError,
)
from app.domain.exceptions.fdc_exceptions import (
    AiProviderUnavailableError,
    FdcDocumentNotFoundError,
    FdcDomainError,
)
from app.domain.factories.jury_strategy_factory import JuryStrategyFactory
from app.domain.ports.defense_ai_ports import DefenseAiDialogPort
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort
from app.domain.ports.repositories import (
    FdcAnalysisRepositoryPort,
    FdcDocumentRepositoryPort,
    ProjectRepositoryPort,
    UnitOfWorkPort,
)
from app.domain.ports.rubric_provider_port import RubricProviderPort

V2_EXPERIENCE_VERSION = "v2"
_TURN_WAIT_SECONDS = 5.0
_TURN_POLL_INTERVAL_SECONDS = 0.02


class SubmitV2DefenseTurnUseCase:
    """Evalúa una respuesta textual V2 con 1 operación IA, idempotencia y recuperación segura."""

    def __init__(
        self,
        project_repo: ProjectRepositoryPort,
        document_repo: FdcDocumentRepositoryPort,
        analysis_repo: FdcAnalysisRepositoryPort,
        defense_repo: DefenseSessionRepositoryPort,
        rubric_provider: RubricProviderPort,
        dialog_port: DefenseAiDialogPort,
        uow: UnitOfWorkPort,
        event_bus: InMemoryEventBus,
        min_words: int = 4,
    ) -> None:
        self._project_repo = project_repo
        self._document_repo = document_repo
        self._analysis_repo = analysis_repo
        self._defense_repo = defense_repo
        self._rubric_provider = rubric_provider
        self._dialog_port = dialog_port
        self._uow = uow
        self._event_bus = event_bus
        self._min_words = min_words

    def execute(self, cmd: SubmitV2TurnCommand) -> V2TurnSubmissionView:
        """Valida pregunta activa, reclama turno atómicamente, evalúa y decide transición."""
        clean_key = cmd.idempotency_key.strip() if cmd.idempotency_key else None
        clean_transcript = " ".join(cmd.transcript_text.split())
        rubric = self._rubric_provider.get_rubric()

        session = self._load_v2_session(cmd.session_id)
        if clean_key:
            reused = self._resolve_idempotent_turn(session, cmd, clean_key, clean_transcript, rubric)
            if reused is not None:
                return reused

        if session.state == DefenseStateStatus.EVALUATING_TURN:
            session, waited_view = self._wait_for_inflight_turn(cmd, clean_key, clean_transcript, rubric)
            if waited_view is not None:
                return waited_view

        self._validate_transcript_and_turn_target(session, cmd, clean_transcript)
        document, project, analysis = self._load_project_context(session.fdc_document_id)

        previous_state = self._defense_repo.claim_session_for_turn_evaluation(
            session.id,
            cmd.question_index,
        )
        if previous_state is None:
            self._uow.rollback()
            if clean_key:
                session, waited_view = self._wait_for_inflight_turn(cmd, clean_key, clean_transcript, rubric)
                if waited_view is not None:
                    return waited_view
            raise InvalidDefenseStateTransitionError(
                message="La sesión no admite evaluar este turno en su estado actual o ya avanzó.",
                context={"session_id": str(session.id), "question_index": cmd.question_index},
            )
        self._uow.commit()

        # Releer tras adquirir la reserva EVALUATING_TURN para operar con el snapshot exacto.
        locked_session = self._load_v2_session(session.id)
        previous_turns = self._defense_repo.list_turns(locked_session.id)
        jury_strategy = JuryStrategyFactory.create(locked_session.jury_profile)

        try:
            turn, all_turns = build_and_apply_v2_turn_decision(
                session=locked_session,
                previous_turns=previous_turns,
                project=project,
                document=document,
                analysis=analysis,
                rubric=rubric,
                jury_strategy=jury_strategy,
                dialog_port=self._dialog_port,
                clean_transcript=clean_transcript,
                cmd=cmd,
                clean_key=clean_key,
            )
            self._defense_repo.add_turn(turn)
            self._defense_repo.update_session(locked_session)
            self._uow.commit()
        except IntegrityError:
            self._release_claim_safely(locked_session.id, previous_state)
            if clean_key:
                raced_session = self._load_v2_session(locked_session.id)
                raced = self._resolve_idempotent_turn(raced_session, cmd, clean_key, clean_transcript, rubric)
                if raced is not None:
                    return raced
            raise InvalidDefenseStateTransitionError(
                message="Conflicto de concurrencia al registrar el turno evaluado.",
                context={"session_id": str(locked_session.id)},
            ) from None
        except FdcDomainError:
            self._release_claim_safely(locked_session.id, previous_state)
            raise
        except Exception as exc:
            self._release_claim_safely(locked_session.id, previous_state)
            raise AiProviderUnavailableError(
                message="El proveedor de evaluación académica falló; no se registraron calificaciones y puedes reintentar.",
                context={"session_id": str(locked_session.id), "reason": str(exc)},
            ) from exc

        publish_v2_turn_events(self._event_bus, locked_session, turn)
        return build_v2_turn_submission_view(locked_session, turn, all_turns, rubric, idempotent_reused=False)

    def _load_v2_session(self, session_id: UUID) -> DefenseSession:
        session = self._defense_repo.get_session(session_id)
        if session is None or session.experience_version != V2_EXPERIENCE_VERSION:
            raise DefenseSessionNotFoundError(
                message=f"No existe la sesión de sustentación V2 '{session_id}'.",
                context={"session_id": str(session_id)},
            )
        return session

    def _resolve_idempotent_turn(
        self,
        session: DefenseSession,
        cmd: SubmitV2TurnCommand,
        clean_key: str,
        clean_transcript: str,
        rubric: RubricDefinition,
    ) -> V2TurnSubmissionView | None:
        existing = self._defense_repo.get_turn_by_idempotency_key(session.id, clean_key)
        if existing is None:
            return None
        if (
            existing.question_index != cmd.question_index
            or existing.is_follow_up != cmd.is_follow_up
            or " ".join(existing.student_transcript.split()) != clean_transcript
        ):
            raise InvalidDefenseStateTransitionError(
                message="La clave de idempotencia ya fue utilizada para otro turno o respuesta distinta.",
                context={"session_id": str(session.id), "idempotency_key": clean_key},
            )
        all_turns = self._defense_repo.list_turns(session.id)
        return build_v2_turn_submission_view(session, existing, all_turns, rubric, idempotent_reused=True)

    def _wait_for_inflight_turn(
        self,
        cmd: SubmitV2TurnCommand,
        clean_key: str | None,
        clean_transcript: str,
        rubric: RubricDefinition,
    ) -> tuple[DefenseSession, V2TurnSubmissionView | None]:
        deadline = time.monotonic() + _TURN_WAIT_SECONDS
        while time.monotonic() < deadline:
            self._uow.rollback()
            current = self._load_v2_session(cmd.session_id)
            if clean_key:
                reused = self._resolve_idempotent_turn(current, cmd, clean_key, clean_transcript, rubric)
                if reused is not None:
                    return current, reused
            if current.state != DefenseStateStatus.EVALUATING_TURN:
                return current, None
            time.sleep(_TURN_POLL_INTERVAL_SECONDS)
        return self._load_v2_session(cmd.session_id), None

    def _validate_transcript_and_turn_target(
        self,
        session: DefenseSession,
        cmd: SubmitV2TurnCommand,
        clean_transcript: str,
    ) -> None:
        if session.state not in (DefenseStateStatus.AURA_SPEAKING, DefenseStateStatus.LISTENING_STUDENT):
            raise InvalidDefenseStateTransitionError(
                message=f"No se permite evaluar respuestas mientras la sesión está en estado {session.state.value}.",
                context={"session_id": str(session.id), "state": session.state.value},
            )
        if not 0 <= cmd.question_index < len(session.planned_questions) or cmd.question_index != session.current_question_index:
            raise InvalidDefenseStateTransitionError(
                message="La respuesta no corresponde al índice de pregunta activa en la sesión.",
                context={"expected": session.current_question_index, "received": cmd.question_index},
            )
        turns = self._defense_repo.list_turns(session.id)
        if session.is_current_prompt_follow_up(turns) != cmd.is_follow_up:
            raise InvalidDefenseStateTransitionError(
                message="El indicador de contrapregunta no coincide con la pregunta activa.",
                context={"expected_follow_up": not cmd.is_follow_up, "received": cmd.is_follow_up},
            )
        word_count = len(clean_transcript.split())
        if word_count < self._min_words:
            raise TranscriptTooShortError(
                message=f"La respuesta necesita al menos {self._min_words} palabras analizables.",
                context={"min_words": self._min_words, "actual_words": word_count},
            )

    def _load_project_context(self, document_id: UUID):
        document = self._document_repo.get(document_id)
        if document is None:
            raise FdcDocumentNotFoundError("Documento F-DC-125 asociado no encontrado.", {"document_id": str(document_id)})
        project = self._project_repo.get(document.project_id)
        analysis = self._analysis_repo.get_by_document_id(document.id)
        if project is None or analysis is None:
            raise FdcDocumentNotFoundError("Análisis F-DC-125 asociado no encontrado.", {"document_id": str(document.id)})
        return document, project, analysis

    def _release_claim_safely(self, session_id: UUID, restore_state: str) -> None:
        try:
            self._uow.rollback()
            self._defense_repo.release_turn_evaluation_claim(session_id, restore_state)
            self._uow.commit()
        except Exception:
            self._uow.rollback()
