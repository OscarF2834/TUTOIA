"""Ensamblaje de dependencias aislado para TutoIA V2 con política de costo adicional cero."""
from collections.abc import Callable
from datetime import datetime, timezone
import math
from uuid import UUID

from sqlalchemy.orm import Session, sessionmaker

from app.application.facades.aura_v2_facade import AuraV2Facade
from app.application.facades.aura_v2_session_facade import AuraV2SessionFacade
from app.application.observers.event_bus import InMemoryEventBus
from app.application.use_cases.create_v2_defense_session import CreateV2DefenseSessionUseCase
from app.application.use_cases.get_v2_defense_session import GetV2DefenseSessionUseCase
from app.application.use_cases.synthesize_v2_session_speech import (
    SynthesizeV2SessionSpeechUseCase,
)
from app.application.use_cases.synthesize_v2_speech import (
    MAX_SYNTHESIZED_AUDIO_BYTES,
    SynthesizeV2SpeechUseCase,
)
from app.application.use_cases.transcribe_v2_answer import TranscribeV2AnswerUseCase
from app.core.settings import Settings
from app.domain.ports.aura_v2_ports import V2RateLimiterPort, V2SessionPlannerPort
from app.domain.ports.defense_ai_ports import SpeechSttPort, SpeechTtsPort
from app.domain.ports.rubric_provider_port import RubricProviderPort
from app.domain.services.v2_speech_normalizer import normalize_v2_speech_text
from app.infrastructure.adapters.edge_tts_adapter import EdgeTtsAdapter, FallbackTtsAdapter
from app.infrastructure.adapters.gemini_tts_adapter import GeminiTtsAdapter
from app.infrastructure.adapters.v2_defense_planner_adapter import (
    FallbackV2SessionPlannerAdapter,
    GeminiV2DefensePlannerAdapter,
    HeuristicV2DefensePlannerAdapter,
)
from app.infrastructure.adapters.v2_rate_limiter_adapter import (
    QuotaGuardedTtsAdapter,
    SlidingWindowRateLimiter,
)
from app.infrastructure.adapters.v2_tts_safety_adapters import TimedTtsAdapter
from app.infrastructure.db.repositories.sqlalchemy_defense_repository import (
    SqlAlchemyDefenseRepository,
)
from app.infrastructure.db.repositories.sqlalchemy_fdc_repositories import (
    SqlAlchemyFdcAnalysisRepository,
    SqlAlchemyFdcDocumentRepository,
    SqlAlchemyProjectRepository,
    SqlAlchemyUnitOfWork,
)

V2_PRIMARY_COLOMBIAN_VOICE = "es-CO-SalomeNeural"
V2_EDGE_TTS_RATE = "+5%"
V2_EDGE_TTS_PITCH = "+0Hz"


def build_v2_tts_adapter(
    settings: Settings,
    override_adapter: SpeechTtsPort | None = None,
) -> SpeechTtsPort:
    """Construye el TTS de V2: Edge TTS (es-CO-SalomeNeural) primario; Gemini deshabilitado por defecto."""
    if override_adapter is not None:
        return override_adapter

    receive_timeout = max(1, math.ceil(settings.V2_TTS_TIMEOUT_SECONDS))
    connect_timeout = max(1, min(settings.V2_EDGE_CONNECT_TIMEOUT_SECONDS, receive_timeout))
    primary_edge = TimedTtsAdapter(
        inner=EdgeTtsAdapter(
            voice=V2_PRIMARY_COLOMBIAN_VOICE,
            rate=V2_EDGE_TTS_RATE,
            pitch=V2_EDGE_TTS_PITCH,
            connect_timeout=connect_timeout,
            receive_timeout=receive_timeout,
            max_audio_bytes=MAX_SYNTHESIZED_AUDIO_BYTES,
        ),
        timeout_seconds=settings.V2_TTS_TIMEOUT_SECONDS,
        max_concurrency=settings.V2_TTS_MAX_CONCURRENCY,
    )

    secondary_opt_in: SpeechTtsPort | None = None
    if settings.V2_ENABLE_GEMINI_TTS_FALLBACK and settings.GEMINI_API_KEY.strip():
        gemini_timeout = max(
            1,
            min(int(math.ceil(settings.V2_TTS_TIMEOUT_SECONDS)), settings.GEMINI_TTS_TIMEOUT_SECONDS),
        )
        timed_gemini = TimedTtsAdapter(
            inner=GeminiTtsAdapter(
                api_key=settings.GEMINI_API_KEY,
                model=settings.GEMINI_TTS_MODEL,
                fallback_models=settings.gemini_tts_fallback_models,
                voice=settings.GEMINI_TTS_VOICE,
                timeout_seconds=gemini_timeout,
                max_retries=0,
                base_delay_seconds=settings.GEMINI_RETRY_BASE_DELAY_SECONDS,
            ),
            timeout_seconds=float(gemini_timeout),
            max_concurrency=settings.V2_TTS_MAX_CONCURRENCY,
        )
        opt_in_quota = SlidingWindowRateLimiter(
            max_requests=settings.V2_GEMINI_TTS_MAX_FALLBACKS_PER_WINDOW,
            window_seconds=float(settings.V2_SPEECH_RATE_LIMIT_WINDOW_SECONDS),
            max_tracked_clients=1,
        )
        secondary_opt_in = QuotaGuardedTtsAdapter(inner=timed_gemini, quota_limiter=opt_in_quota)

    return FallbackTtsAdapter(
        primary=primary_edge,
        secondary=secondary_opt_in,
        primary_name="edge",
        secondary_name="gemini",
    )


def close_v2_tts_resources(adapter: SpeechTtsPort | None) -> None:
    """Libera determinísticamente ejecutores o recursos asociados a la cadena TTS V2."""
    if adapter is None:
        return
    close_fn = getattr(adapter, "close", None)
    if callable(close_fn):
        close_fn()
        return
    if isinstance(adapter, FallbackTtsAdapter):
        close_v2_tts_resources(adapter._primary)
        close_v2_tts_resources(adapter._secondary)


def build_v2_rate_limiter(
    settings: Settings,
    override_limiter: V2RateLimiterPort | None = None,
) -> V2RateLimiterPort:
    """Construye el limitador de tasa acotado en memoria para endpoints V2."""
    if override_limiter is not None:
        return override_limiter
    return SlidingWindowRateLimiter(
        max_requests=settings.V2_SPEECH_RATE_LIMIT_REQUESTS,
        window_seconds=float(settings.V2_SPEECH_RATE_LIMIT_WINDOW_SECONDS),
        max_tracked_clients=settings.V2_SPEECH_MAX_TRACKED_CLIENTS,
    )


def build_aura_v2_facade(
    tts_port: SpeechTtsPort,
    rate_limiter: V2RateLimiterPort,
) -> AuraV2Facade:
    """Ensambla AuraV2Facade con los casos de uso autorizados de Fase 2."""
    return AuraV2Facade(
        speech_uc=SynthesizeV2SpeechUseCase(
            tts_port=tts_port,
            rate_limiter=rate_limiter,
            text_normalizer=normalize_v2_speech_text,
        )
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


def _make_preparing_heartbeat(session_factory: sessionmaker) -> Callable[[UUID, datetime], bool]:
    """Crea un renovador de reserva con sesión DB corta e independiente por tick."""

    def _touch(session_id: UUID, refreshed_at: datetime) -> bool:
        with session_factory() as db:
            repo = SqlAlchemyDefenseRepository(db)
            updated = repo.touch_preparing_reservation(session_id, refreshed_at)
            db.commit()
            return updated

    return _touch


def build_aura_v2_session_facade(
    session: Session,
    *,
    rubric_provider: RubricProviderPort,
    planner_port: V2SessionPlannerPort,
    stt_port: SpeechSttPort,
    max_audio_bytes: int,
    tts_port: SpeechTtsPort,
    rate_limiter: V2RateLimiterPort,
    event_bus: InMemoryEventBus,
    default_max_follow_ups: int,
    preparing_ttl_seconds: float = 60.0,
    session_factory: sessionmaker | None = None,
) -> AuraV2SessionFacade:
    """Ensambla AuraV2SessionFacade acoplada a la sesión DB de la petición."""
    defense_repo = SqlAlchemyDefenseRepository(session)
    heartbeat_fn = _make_preparing_heartbeat(session_factory) if session_factory is not None else None
    return AuraV2SessionFacade(
        create_uc=CreateV2DefenseSessionUseCase(
            project_repo=SqlAlchemyProjectRepository(session),
            document_repo=SqlAlchemyFdcDocumentRepository(session),
            analysis_repo=SqlAlchemyFdcAnalysisRepository(session),
            defense_repo=defense_repo,
            rubric_provider=rubric_provider,
            planner_port=planner_port,
            uow=SqlAlchemyUnitOfWork(session),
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
    )
