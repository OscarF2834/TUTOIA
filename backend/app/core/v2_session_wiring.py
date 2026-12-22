"""Ensamblaje de dependencias de sesiones y planificador exclusivo para TutoIA V2."""
from collections.abc import Callable
from datetime import datetime
from uuid import UUID

from sqlalchemy.orm import Session, sessionmaker

from app.application.facades.aura_v2_session_facade import AuraV2SessionFacade
from app.application.observers.event_bus import InMemoryEventBus
from app.application.use_cases.create_v2_defense_session import CreateV2DefenseSessionUseCase
from app.application.use_cases.get_v2_defense_results import GetV2DefenseResultsUseCase
from app.application.use_cases.get_v2_defense_session import GetV2DefenseSessionUseCase
from app.application.use_cases.submit_v2_defense_turn import SubmitV2DefenseTurnUseCase
from app.application.use_cases.synthesize_v2_session_speech import (
    SynthesizeV2SessionSpeechUseCase,
)
from app.application.use_cases.transcribe_v2_answer import TranscribeV2AnswerUseCase
from app.core.settings import Settings
from app.domain.ports.aura_v2_ports import V2RateLimiterPort, V2SessionPlannerPort
from app.domain.ports.defense_ai_ports import DefenseAiDialogPort, SpeechSttPort, SpeechTtsPort
from app.domain.ports.rubric_provider_port import RubricProviderPort
from app.domain.services.v2_speech_normalizer import normalize_v2_speech_text
from app.infrastructure.adapters.gemini_defense_dialog_adapter import (
    GeminiDefenseDialogAdapter,
)
from app.infrastructure.adapters.v2_defense_planner_adapter import (
    FallbackV2SessionPlannerAdapter,
    GeminiV2DefensePlannerAdapter,
    HeuristicV2DefensePlannerAdapter,
)
from app.infrastructure.db.repositories.sqlalchemy_defense_repository import (
    SqlAlchemyDefenseRepository,
)
from app.infrastructure.db.repositories.sqlalchemy_fdc_repositories import (
    SqlAlchemyFdcAnalysisRepository,
    SqlAlchemyFdcDocumentRepository,
    SqlAlchemyProjectRepository,
    SqlAlchemyUnitOfWork,
)


def build_v2_session_planner(
    settings: Settings,
    override_planner: V2SessionPlannerPort | None = None,
) -> V2SessionPlannerPort:
    """Construye el planificador exclusivo V2 (Gemini 3 preguntas + respaldo heurístico V2)."""
    if override_planner is not None:
        return override_planner
    heuristic = HeuristicV2DefensePlannerAdapter()
    if not settings.GEMINI_API_KEY.strip():
        return heuristic
    gemini = GeminiV2DefensePlannerAdapter(
        api_key=settings.GEMINI_API_KEY,
        model=settings.GEMINI_DIALOG_MODEL,
        fallback_models=settings.gemini_dialog_fallback_models,
        timeout_seconds=settings.GEMINI_TIMEOUT_SECONDS,
        max_retries=settings.GEMINI_MAX_RETRIES,
        base_delay_seconds=settings.GEMINI_RETRY_BASE_DELAY_SECONDS,
    )
    return FallbackV2SessionPlannerAdapter(primary=gemini, secondary=heuristic)


def build_v2_dialog_adapter(
    settings: Settings,
    override_dialog: DefenseAiDialogPort | None = None,
) -> DefenseAiDialogPort:
    """Construye el evaluador V2 puro con Gemini, sin fallback heurístico de calificaciones."""
    if override_dialog is not None:
        return override_dialog
    return GeminiDefenseDialogAdapter(
        api_key=settings.GEMINI_API_KEY,
        model=settings.GEMINI_DIALOG_MODEL,
        fallback_models=settings.gemini_dialog_fallback_models,
        timeout_seconds=settings.GEMINI_TIMEOUT_SECONDS,
        max_retries=settings.GEMINI_MAX_RETRIES,
        base_delay_seconds=settings.GEMINI_RETRY_BASE_DELAY_SECONDS,
    )


def _make_preparing_heartbeat(session_factory: sessionmaker) -> Callable[[UUID, datetime], bool]:
    """Crea un renovador de reserva con sesión DB corta e independiente por tick."""

    def _touch(session_id: UUID, refreshed_at: datetime) -> bool:
        with session_factory() as db:
            repo = SqlAlchemyDefenseRepository(db)
            updated = repo.touch_preparing_reservation(session_id, refreshed_at)
            db.commit()
            return updated

    return _touch


def _make_turn_evaluation_heartbeat(
    session_factory: sessionmaker,
) -> Callable[[UUID, str, datetime], bool]:
    """Renueva el heartbeat de EVALUATING_TURN en una sesión corta verificando token."""

    def _touch(session_id: UUID, lock_token: str, refreshed_at: datetime) -> bool:
        with session_factory() as db:
            repo = SqlAlchemyDefenseRepository(db)
            updated = repo.touch_turn_evaluation_reservation(session_id, lock_token, refreshed_at)
            db.commit()
            return updated

    return _touch


def build_aura_v2_session_facade(
    session: Session,
    *,
    rubric_provider: RubricProviderPort,
    planner_port: V2SessionPlannerPort,
    dialog_port: DefenseAiDialogPort,
    stt_port: SpeechSttPort,
    max_audio_bytes: int,
    min_words: int,
    tts_port: SpeechTtsPort,
    rate_limiter: V2RateLimiterPort,
    event_bus: InMemoryEventBus,
    default_max_follow_ups: int,
    preparing_ttl_seconds: float = 60.0,
    turn_evaluation_ttl_seconds: float = 45.0,
    session_factory: sessionmaker | None = None,
) -> AuraV2SessionFacade:
    """Ensambla AuraV2SessionFacade acoplada a la sesión DB de la petición."""
    project_repo = SqlAlchemyProjectRepository(session)
    document_repo = SqlAlchemyFdcDocumentRepository(session)
    analysis_repo = SqlAlchemyFdcAnalysisRepository(session)
    defense_repo = SqlAlchemyDefenseRepository(session)
    uow = SqlAlchemyUnitOfWork(session)
    heartbeat_fn = _make_preparing_heartbeat(session_factory) if session_factory is not None else None
    turn_heartbeat_fn = (
        _make_turn_evaluation_heartbeat(session_factory) if session_factory is not None else None
    )
    return AuraV2SessionFacade(
        create_uc=CreateV2DefenseSessionUseCase(
            project_repo=project_repo,
            document_repo=document_repo,
            analysis_repo=analysis_repo,
            defense_repo=defense_repo,
            rubric_provider=rubric_provider,
            planner_port=planner_port,
            uow=uow,
            event_bus=event_bus,
            default_max_follow_ups=default_max_follow_ups,
            preparing_ttl_seconds=preparing_ttl_seconds,
            heartbeat_fn=heartbeat_fn,
        ),
        get_uc=GetV2DefenseSessionUseCase(
            defense_repo=defense_repo,
            rubric_provider=rubric_provider,
        ),
        transcribe_uc=TranscribeV2AnswerUseCase(
            defense_repo=defense_repo,
            stt_port=stt_port,
            rate_limiter=rate_limiter,
            max_audio_bytes=max_audio_bytes,
        ),
        speech_uc=SynthesizeV2SessionSpeechUseCase(
            defense_repo=defense_repo,
            tts_port=tts_port,
            rate_limiter=rate_limiter,
            text_normalizer=normalize_v2_speech_text,
        ),
        submit_turn_uc=SubmitV2DefenseTurnUseCase(
            project_repo=project_repo,
            document_repo=document_repo,
            analysis_repo=analysis_repo,
            defense_repo=defense_repo,
            rubric_provider=rubric_provider,
            dialog_port=dialog_port,
            uow=uow,
            event_bus=event_bus,
            min_words=min_words,
            turn_evaluation_ttl_seconds=turn_evaluation_ttl_seconds,
            heartbeat_fn=turn_heartbeat_fn,
        ),
        get_results_uc=GetV2DefenseResultsUseCase(
            defense_repo=defense_repo,
            rubric_provider=rubric_provider,
        ),
    )
