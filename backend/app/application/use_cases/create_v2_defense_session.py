"""Caso de uso: crear o recuperar idempotentemente una sesión de sustentación V2."""
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
import logging
import threading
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
from app.domain.strategies.aura_v2_defense_policy import V2_MAIN_QUESTION_COUNT, V2_THEMATIC_AXES

V2_EXPERIENCE_VERSION = "v2"
logger = logging.getLogger("tutoia.v2.session")
_RESERVATION_WAIT_SECONDS = 5.0
_RESERVATION_POLL_INTERVAL_SECONDS = 0.02


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


class CreateV2DefenseSessionUseCase:
    """Crea una sesión V2 con reserva atómica, heartbeat activo y finalización verificada."""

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
        preparing_ttl_seconds: float = 60.0,
        heartbeat_fn: Callable[[UUID, datetime], bool] | None = None,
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
        self._preparing_ttl_seconds = preparing_ttl_seconds
        self._heartbeat_fn = heartbeat_fn

    def execute(self, cmd: CreateV2DefenseSessionCommand) -> V2DefenseSessionView:
        """Reserva atómicamente, renueva lease durante planificación y finaliza verificando propiedad."""
        clean_key = cmd.idempotency_key.strip() if cmd.idempotency_key else None
        rubric = self._rubric_provider.get_rubric()

        existing_view = self._resolve_existing_if_ready(cmd.document_id, clean_key, rubric)
        if existing_view is not None:
            return existing_view

        document, project, analysis = self._load_valid_fdc_125(cmd.document_id)
        strategy = JuryStrategyFactory.create(cmd.jury_profile)
        max_follow_ups = self._default_max_follow_ups if cmd.max_follow_ups_per_question is None else cmd.max_follow_ups_per_question

        session, reused_view = self._acquire_reservation(document.id, strategy.profile, max_follow_ups, clean_key, rubric)
        if reused_view is not None:
            return reused_view
        if session is None:
            raise InvalidDefenseStateTransitionError(
                message="Existe una inicialización concurrente de sesión V2 en curso; reintenta en unos instantes.",
                context={"document_id": str(document.id)},
            )

        stop_hb, hb_thread = self._start_heartbeat(session.id)
        try:
            prep = self._planner_port.generate_v2_session_plan(
                DefensePreparationInput(
                    project=project,
                    fdc_type=document.fdc_type,
                    analysis=analysis,
                    jury_strategy=strategy,
                    session_seed=clean_key or str(session.id),
                )
            )
            self._assert_valid_v2_plan(prep.questions, prep.model_used)
        except Exception:
            self._stop_heartbeat(stop_hb, hb_thread)
            self._release_failed_reservation(session.id)
            raise
        self._stop_heartbeat(stop_hb, hb_thread)

        session.mark_questions_ready(prep.questions, prep.custom_vocabulary)
        session.ai_fallback_used = prep.model_used.startswith("heuristic")
        session.planning_model_used = prep.model_used
        logger.info(
            "Sesión V2 planificada | session_id=%s | jury=%s | planning_model_used=%s | ai_fallback_used=%s | latency_ms=%d",
            session.id,
            strategy.profile.value,
            session.planning_model_used,
            session.ai_fallback_used,
            prep.latency_ms,
        )
        finalized = self._defense_repo.finalize_preparing_session(session)
        if not finalized:
            self._uow.rollback()
            winner = self._wait_for_concurrent_winner(document.id, clean_key, rubric)
            if winner is not None:
                return winner
            raise InvalidDefenseStateTransitionError(
                message="La reserva de planificación expiró antes de finalizar; reintenta la operación.",
                context={"document_id": str(document.id)},
            )
        self._uow.commit()

        self._event_bus.publish(
            DefenseSessionCreatedEvent(
                session_id=session.id,
                fdc_document_id=document.id,
                jury_profile=strategy.profile.value,
                occurred_at=session.created_at,
            )
        )
        return build_v2_session_view(session, [], rubric, idempotent_reused=False)

    def _load_valid_fdc_125(self, document_id: UUID):
        document = self._document_repo.get(document_id)
        if document is None:
            raise FdcDocumentNotFoundError(f"No existe el documento F-DC-125 '{document_id}'.", {"document_id": str(document_id)})
        if document.fdc_type != FdcType.FDC_125:
            raise UnsupportedFdcTypeError(
                "TutoIA V2 solo admite informes finales en formato F-DC-125.",
                {"document_id": str(document_id), "fdc_type": document.fdc_type.value},
            )
        project = self._project_repo.get(document.project_id)
        analysis = self._analysis_repo.get_by_document_id(document.id)
        if project is None or analysis is None:
            raise FdcDocumentNotFoundError(
                f"El documento F-DC-125 '{document_id}' no tiene análisis completo.",
                {"document_id": str(document_id)},
            )
        return document, project, analysis

    def _acquire_reservation(self, document_id: UUID, jury_profile, max_follow_ups: int, clean_key: str | None, rubric):
        for _attempt in range(2):
            candidate = DefenseSession(
                id=uuid4(),
                fdc_document_id=document_id,
                jury_profile=jury_profile,
                state=DefenseStateStatus.PREPARING,
                current_question_index=0,
                planned_questions=[],
                custom_vocabulary=[],
                created_at=datetime.now(timezone.utc),
                experience_version=V2_EXPERIENCE_VERSION,
                max_follow_ups_per_question=max_follow_ups,
                idempotency_key=clean_key,
            )
            try:
                self._defense_repo.add_session(candidate)
                self._uow.commit()
                return candidate, None
            except IntegrityError:
                self._uow.rollback()
                winner = self._wait_for_concurrent_winner(document_id, clean_key, rubric)
                if winner is not None:
                    return None, winner
        return None, None

    def _start_heartbeat(self, session_id: UUID) -> tuple[threading.Event, threading.Thread | None]:
        stop_event = threading.Event()
        if self._heartbeat_fn is None:
            return stop_event, None
        interval = min(10.0, max(0.01, self._preparing_ttl_seconds / 3.0))

        def _beat() -> None:
            while not stop_event.wait(interval):
                try:
                    if not self._heartbeat_fn(session_id, datetime.now(timezone.utc)):  # type: ignore[misc]
                        break
                except Exception:
                    break

        thread = threading.Thread(target=_beat, name=f"v2-hb-{str(session_id)[:8]}", daemon=True)
        thread.start()
        return stop_event, thread

    @staticmethod
    def _stop_heartbeat(stop_event: threading.Event, thread: threading.Thread | None) -> None:
        stop_event.set()
        if thread is not None and thread.is_alive():
            thread.join(timeout=1.0)

    def _resolve_existing_if_ready(self, document_id: UUID, clean_key: str | None, rubric) -> V2DefenseSessionView | None:
        found = self._find_conflict_or_active(document_id, clean_key)
        if found is None:
            return None
        if found.state != DefenseStateStatus.PREPARING:
            return build_v2_session_view(found, self._defense_repo.list_turns(found.id), rubric, idempotent_reused=True)
        if self._try_reclaim_stale_preparing(found):
            return None
        return self._wait_for_concurrent_winner(document_id, clean_key, rubric)

    def _wait_for_concurrent_winner(self, document_id: UUID, clean_key: str | None, rubric) -> V2DefenseSessionView | None:
        deadline = time.monotonic() + _RESERVATION_WAIT_SECONDS
        while time.monotonic() < deadline:
            self._uow.rollback()
            found = self._find_conflict_or_active(document_id, clean_key)
            if found is None:
                return None
            if found.state != DefenseStateStatus.PREPARING and found.planned_questions:
                return build_v2_session_view(found, self._defense_repo.list_turns(found.id), rubric, idempotent_reused=True)
            if found.state == DefenseStateStatus.PREPARING and self._try_reclaim_stale_preparing(found):
                return None
            time.sleep(_RESERVATION_POLL_INTERVAL_SECONDS)
        return None

    def _find_conflict_or_active(self, document_id: UUID, clean_key: str | None) -> DefenseSession | None:
        if clean_key:
            by_key = self._defense_repo.get_session_by_idempotency_key(clean_key)
            if by_key is not None:
                self._assert_key_matches_target(by_key, document_id, clean_key)
                return by_key
        return self._defense_repo.get_active_session_for_document(document_id, V2_EXPERIENCE_VERSION)

    def _try_reclaim_stale_preparing(self, session: DefenseSession) -> bool:
        now = datetime.now(timezone.utc)
        if (now - _as_utc(session.created_at)).total_seconds() < self._preparing_ttl_seconds:
            return False
        stale_before = now - timedelta(seconds=self._preparing_ttl_seconds)
        reclaimed = self._defense_repo.delete_stale_preparing_session(session.id, stale_before)
        self._uow.commit() if reclaimed else self._uow.rollback()
        return reclaimed

    def _release_failed_reservation(self, session_id: UUID) -> None:
        try:
            self._uow.rollback()
            self._defense_repo.delete_session(session_id)
            self._uow.commit()
        except Exception:
            self._uow.rollback()

    @staticmethod
    def _assert_key_matches_target(existing: DefenseSession, document_id: UUID, clean_key: str) -> None:
        if existing.experience_version != V2_EXPERIENCE_VERSION or existing.fdc_document_id != document_id:
            raise InvalidDefenseStateTransitionError(
                "La clave de idempotencia ya fue utilizada para otro documento o versión.",
                {"idempotency_key": clean_key},
            )

    @staticmethod
    def _assert_valid_v2_plan(questions: list, model_used: str) -> None:
        if len(questions) != V2_MAIN_QUESTION_COUNT or [q.index for q in questions] != [0, 1, 2] or tuple(q.thematic_axis for q in questions) != V2_THEMATIC_AXES:
            raise AiResponseValidationError(
                "El plan V2 debe contener exactamente 3 preguntas con índices [0, 1, 2] y ejes únicos en orden.",
                {"received": len(questions), "model": model_used},
            )
