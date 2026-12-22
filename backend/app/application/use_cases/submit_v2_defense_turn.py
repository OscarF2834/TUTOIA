"""Caso de uso: evaluar conversacionalmente una respuesta textual V2 (sin re-transcribir)."""
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
import time
from uuid import UUID, uuid4

from sqlalchemy.exc import IntegrityError

from app.application.dto.aura_v2_turn_dtos import (
    SubmitV2TurnCommand,
    V2TurnSubmissionView,
    build_v2_turn_submission_view,
)
from app.application.observers.event_bus import InMemoryEventBus
from app.application.use_cases.v2_turn_evaluation_helpers import (
    assert_locked_prompt_matches_command,
    build_and_apply_v2_turn_decision,
    publish_v2_turn_events,
)
from app.application.use_cases.v2_turn_lock_heartbeat import (
    as_utc,
    start_turn_heartbeat,
    stop_turn_heartbeat,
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
    """Evalúa una respuesta textual V2 con lease TTL, heartbeat, token y cero fallback heurístico."""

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
        turn_evaluation_ttl_seconds: float = 45.0,
        heartbeat_fn: Callable[[UUID, str, datetime], bool] | None = None,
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
        self._turn_evaluation_ttl_seconds = turn_evaluation_ttl_seconds
        self._heartbeat_fn = heartbeat_fn

    def execute(self, cmd: SubmitV2TurnCommand) -> V2TurnSubmissionView:
        """Valida pregunta activa, adquiere reserva con token/heartbeat y finaliza atómicamente."""
        clean_key = cmd.idempotency_key.strip() if cmd.idempotency_key else None
        clean_transcript = " ".join(cmd.transcript_text.split())
        rubric = self._rubric_provider.get_rubric()

        session = self._load_v2_session(cmd.session_id)
        if clean_key:
            reused = self._resolve_idempotent_turn(session, cmd, clean_key, clean_transcript, rubric)
            if reused is not None:
                return reused

        initial_turn_count = len(self._defense_repo.list_turns(session.id))
        if session.state == DefenseStateStatus.EVALUATING_TURN:
            if self._try_reclaim_stale_turn_lock(session):
                session = self._load_v2_session(cmd.session_id)
            else:
                session, waited_view = self._wait_for_inflight_turn(cmd, clean_key, clean_transcript, rubric)
                if waited_view is not None:
                    return waited_view
                if len(self._defense_repo.list_turns(session.id)) > initial_turn_count:
                    raise InvalidDefenseStateTransitionError(
                        message="El turno activo cambió mientras se esperaba una evaluación concurrente.",
                        context={"session_id": str(session.id), "question_index": cmd.question_index},
                    )

        self._validate_transcript_and_turn_target(session, cmd, clean_transcript)
        document, project, analysis = self._load_project_context(session.fdc_document_id)

        lock_token = uuid4().hex
        previous_state = self._defense_repo.claim_session_for_turn_evaluation(
            session.id, cmd.question_index, cmd.is_follow_up, lock_token, datetime.now(timezone.utc),
        )
        if previous_state is None:
            self._uow.rollback()
            if clean_key or self._load_v2_session(session.id).state == DefenseStateStatus.EVALUATING_TURN:
                _s, waited_view = self._wait_for_inflight_turn(cmd, clean_key, clean_transcript, rubric)
                if waited_view is not None:
                    return waited_view
            raise InvalidDefenseStateTransitionError(
                message="La sesión no admite evaluar este turno en su estado actual o ya avanzó.",
                context={"session_id": str(session.id), "question_index": cmd.question_index},
            )
        self._uow.commit()

        locked_session = self._load_v2_session(session.id)
        previous_turns = self._defense_repo.list_turns(locked_session.id)
        try:
            assert_locked_prompt_matches_command(locked_session, previous_turns, cmd)
        except FdcDomainError:
            self._release_claim_safely(locked_session.id, lock_token, previous_state)
            raise

        jury_strategy = JuryStrategyFactory.create(locked_session.jury_profile)
        stop_hb, hb_thread = start_turn_heartbeat(
            self._heartbeat_fn, locked_session.id, lock_token, self._turn_evaluation_ttl_seconds,
        )
        try:
            turn, all_turns = build_and_apply_v2_turn_decision(
                session=locked_session, previous_turns=previous_turns, project=project, document=document,
                analysis=analysis, rubric=rubric, jury_strategy=jury_strategy, dialog_port=self._dialog_port,
                clean_transcript=clean_transcript, cmd=cmd, clean_key=clean_key,
            )
            stop_turn_heartbeat(stop_hb, hb_thread)
            finalized = self._defense_repo.finalize_turn_evaluation(locked_session, turn, lock_token)
            if not finalized:
                self._uow.rollback()
                if clean_key:
                    reused = self._resolve_idempotent_turn(self._load_v2_session(locked_session.id), cmd, clean_key, clean_transcript, rubric)
                    if reused is not None:
                        return reused
                raise InvalidDefenseStateTransitionError(
                    message="La reserva de evaluación expiró antes de persistir el turno; reintenta la operación.",
                    context={"session_id": str(locked_session.id)},
                )
            self._uow.commit()
        except IntegrityError:
            self._release_claim_safely(locked_session.id, lock_token, previous_state)
            if clean_key:
                raced = self._resolve_idempotent_turn(self._load_v2_session(locked_session.id), cmd, clean_key, clean_transcript, rubric)
                if raced is not None:
                    return raced
            raise InvalidDefenseStateTransitionError(
                message="Conflicto de concurrencia al registrar el turno evaluado.",
                context={"session_id": str(locked_session.id)},
            ) from None
        except FdcDomainError:
            self._release_claim_safely(locked_session.id, lock_token, previous_state)
            raise
        except Exception as exc:
            self._release_claim_safely(locked_session.id, lock_token, previous_state)
            raise AiProviderUnavailableError(
                message="El proveedor de evaluación académica falló; no se registraron calificaciones y puedes reintentar.",
                context={"session_id": str(locked_session.id), "reason": str(exc)},
            ) from exc
        finally:
            stop_turn_heartbeat(stop_hb, hb_thread)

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
        self, session: DefenseSession, cmd: SubmitV2TurnCommand, clean_key: str,
        clean_transcript: str, rubric: RubricDefinition,
    ) -> V2TurnSubmissionView | None:
        existing = self._defense_repo.get_turn_by_idempotency_key(session.id, clean_key)
        if existing is None:
            return None
        if (
            existing.question_index != cmd.question_index
            or existing.is_follow_up != cmd.is_follow_up
            or existing.input_mode != cmd.input_mode
            or " ".join(existing.student_transcript.split()) != clean_transcript
        ):
            raise InvalidDefenseStateTransitionError(
                message="La clave de idempotencia ya fue utilizada para otro turno o respuesta distinta.",
                context={"session_id": str(session.id), "idempotency_key": clean_key},
            )
        return build_v2_turn_submission_view(session, existing, self._defense_repo.list_turns(session.id), rubric, idempotent_reused=True)

    def _try_reclaim_stale_turn_lock(self, session: DefenseSession) -> bool:
        now = datetime.now(timezone.utc)
        hb = session.evaluating_lock_heartbeat_at
        if hb is not None and (now - as_utc(hb)).total_seconds() < self._turn_evaluation_ttl_seconds:
            return False
        reclaimed = self._defense_repo.release_stale_turn_evaluation_claim(session.id, now - timedelta(seconds=self._turn_evaluation_ttl_seconds))
        self._uow.commit() if reclaimed else self._uow.rollback()
        return reclaimed

    def _wait_for_inflight_turn(
        self, cmd: SubmitV2TurnCommand, clean_key: str | None, clean_transcript: str, rubric: RubricDefinition,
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
            if self._try_reclaim_stale_turn_lock(current):
                return self._load_v2_session(cmd.session_id), None
            time.sleep(_TURN_POLL_INTERVAL_SECONDS)
        return self._load_v2_session(cmd.session_id), None

    def _validate_transcript_and_turn_target(self, session: DefenseSession, cmd: SubmitV2TurnCommand, clean_transcript: str) -> None:
        if session.state not in (DefenseStateStatus.AURA_SPEAKING, DefenseStateStatus.LISTENING_STUDENT):
            raise InvalidDefenseStateTransitionError(
                message=f"No se permite evaluar respuestas mientras la sesión está en estado {session.state.value}.",
                context={"session_id": str(session.id), "state": session.state.value},
            )
        turns = self._defense_repo.list_turns(session.id)
        assert_locked_prompt_matches_command(session, turns, cmd)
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

    def _release_claim_safely(self, session_id: UUID, lock_token: str, restore_state: str) -> None:
        try:
            self._uow.rollback()
            self._defense_repo.release_turn_evaluation_claim(session_id, lock_token, restore_state)
            self._uow.commit()
        except Exception:
            self._uow.rollback()
