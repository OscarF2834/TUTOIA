""" Constructores cohesivos de adaptadores de IA, voz y bus de eventos para V1 (SRP)."""
from datetime import datetime, timezone

from app.application.observers.event_bus import AuditLogObserver, InMemoryEventBus
from app.application.pipelines.fdc_ingestion.base_handler import IngestionHandler
from app.application.pipelines.fdc_ingestion.fdc_structure_handler import FdcStructureHandler
from app.application.pipelines.fdc_ingestion.gemini_upload_handler import GeminiUploadHandler
from app.application.pipelines.fdc_ingestion.mime_extension_handler import MimeExtensionHandler
from app.application.pipelines.fdc_ingestion.size_integrity_handler import SizeIntegrityHandler
from app.application.pipelines.fdc_ingestion.text_readability_handler import TextReadabilityHandler
from app.core.settings import Settings
from app.domain.events.defense_events import (
    DefenseAiFallbackTriggeredEvent,
    DefenseSessionCompletedEvent,
    DefenseSessionCreatedEvent,
    DefenseTurnEvaluatedEvent,
)
from app.domain.events.fdc_events import FdcDocumentAnalyzedEvent, FdcIngestionFailedEvent
from app.domain.events.validation_events import HumanEvaluationRecordedEvent
from app.domain.ports.ai_fdc_analyzer_port import AiFdcAnalyzerPort
from app.domain.ports.defense_ai_ports import (
    DefenseAiDialogPort,
    SpeechSttPort,
    SpeechTtsPort,
)
from app.domain.ports.document_reader_port import DocumentReaderPort
from app.infrastructure.adapters.edge_tts_adapter import EdgeTtsAdapter, FallbackTtsAdapter
from app.infrastructure.adapters.fallback_defense_dialog_adapter import (
    FallbackDefenseDialogAdapter,
)
from app.infrastructure.adapters.gemini_defense_dialog_adapter import (
    GeminiDefenseDialogAdapter,
)
from app.infrastructure.adapters.gemini_genai_adapter import GeminiGenAiAdapter
from app.infrastructure.adapters.gemini_transcribe_adapter import GeminiTranscribeAdapter
from app.infrastructure.adapters.gemini_tts_adapter import GeminiTtsAdapter
from app.infrastructure.adapters.heuristic_defense_dialog_adapter import (
    HeuristicDefenseDialogAdapter,
)
from app.infrastructure.adapters.resilient_ai_analyzer import ResilientAiAnalyzer


def build_v1_event_bus() -> InMemoryEventBus:
    """Registra los observadores de auditoría sobre los eventos de dominio V1."""
    bus = InMemoryEventBus()
    audit = AuditLogObserver()
    bus.subscribe(FdcDocumentAnalyzedEvent, audit.on_analyzed)
    bus.subscribe(FdcIngestionFailedEvent, audit.on_failed)
    bus.subscribe(DefenseSessionCreatedEvent, audit.on_defense_created)
    bus.subscribe(DefenseTurnEvaluatedEvent, audit.on_defense_turn)
    bus.subscribe(DefenseSessionCompletedEvent, audit.on_defense_completed)
    bus.subscribe(DefenseAiFallbackTriggeredEvent, audit.on_defense_ai_fallback)
    bus.subscribe(HumanEvaluationRecordedEvent, audit.on_human_evaluation_recorded)
    return bus


def build_v1_fdc_analyzer(
    settings: Settings,
    override_analyzer: AiFdcAnalyzerPort | None = None,
) -> AiFdcAnalyzerPort:
    """Construye el analizador multimodal FDC de V1 con reintentos y modelos de respaldo."""
    if override_analyzer is not None:
        return override_analyzer
    raw_gemini = GeminiGenAiAdapter(
        api_key=settings.GEMINI_API_KEY,
        model=settings.GEMINI_ANALYSIS_MODEL,
        timeout_seconds=settings.GEMINI_TIMEOUT_SECONDS,
    )
    return ResilientAiAnalyzer(
        inner=raw_gemini,
        fallback_models=settings.gemini_fallback_models,
        max_retries=settings.GEMINI_MAX_RETRIES,
        base_delay_seconds=settings.GEMINI_RETRY_BASE_DELAY_SECONDS,
    )


def build_v1_dialog_adapter(
    settings: Settings,
    override_dialog: DefenseAiDialogPort | None,
    event_bus: InMemoryEventBus,
) -> DefenseAiDialogPort:
    """Construye el motor de diálogo V1 con respaldo heurístico local."""
    if override_dialog is not None:
        return override_dialog
    primary = GeminiDefenseDialogAdapter(
        api_key=settings.GEMINI_API_KEY,
        model=settings.GEMINI_DIALOG_MODEL,
        fallback_models=settings.gemini_dialog_fallback_models,
        timeout_seconds=settings.GEMINI_TIMEOUT_SECONDS,
        max_retries=settings.GEMINI_MAX_RETRIES,
        base_delay_seconds=settings.GEMINI_RETRY_BASE_DELAY_SECONDS,
    )
    secondary = HeuristicDefenseDialogAdapter()
    return FallbackDefenseDialogAdapter(
        primary=primary,
        secondary=secondary,
        on_fallback=lambda op, err, model: event_bus.publish(
            DefenseAiFallbackTriggeredEvent(
                operation=op,
                primary_error=err,
                fallback_model=model,
                occurred_at=datetime.now(timezone.utc),
            )
        ),
    )


def build_v1_tts_adapter(
    settings: Settings,
    override_tts: SpeechTtsPort | None = None,
) -> SpeechTtsPort:
    """Construye la cadena TTS de V1 respetando íntegramente TTS_PROVIDER."""
    if override_tts is not None:
        return override_tts
    edge_adapter = EdgeTtsAdapter(
        voice=settings.EDGE_TTS_VOICE,
        rate=settings.EDGE_TTS_RATE,
        pitch=settings.EDGE_TTS_PITCH,
    )
    gemini_adapter = (
        GeminiTtsAdapter(
            api_key=settings.GEMINI_API_KEY,
            model=settings.GEMINI_TTS_MODEL,
            fallback_models=settings.gemini_tts_fallback_models,
            voice=settings.GEMINI_TTS_VOICE,
            timeout_seconds=settings.GEMINI_TTS_TIMEOUT_SECONDS,
            max_retries=settings.GEMINI_TTS_MAX_RETRIES,
            base_delay_seconds=settings.GEMINI_RETRY_BASE_DELAY_SECONDS,
        )
        if settings.GEMINI_API_KEY.strip()
        else None
    )
    if settings.TTS_PROVIDER.strip().lower() == "edge" or gemini_adapter is None:
        return FallbackTtsAdapter(
            primary=edge_adapter,
            secondary=gemini_adapter,
            primary_name="edge",
            secondary_name="gemini",
        )
    return FallbackTtsAdapter(
        primary=gemini_adapter,
        secondary=edge_adapter,
        primary_name="gemini",
        secondary_name="edge",
    )


def build_v1_stt_adapter(
    settings: Settings,
    override_stt: SpeechSttPort | None = None,
) -> SpeechSttPort:
    """Construye el adaptador de transcripción de audio STT de V1."""
    if override_stt is not None:
        return override_stt
    return GeminiTranscribeAdapter(
        api_key=settings.GEMINI_API_KEY,
        model=settings.GEMINI_TRANSCRIBE_MODEL,
        fallback_models=settings.gemini_transcribe_fallback_models,
        max_audio_bytes=settings.defense_max_audio_bytes,
        timeout_seconds=settings.GEMINI_TIMEOUT_SECONDS,
        max_retries=settings.GEMINI_MAX_RETRIES,
        base_delay_seconds=settings.GEMINI_RETRY_BASE_DELAY_SECONDS,
    )


def build_v1_fdc_pipeline(
    max_bytes: int,
    min_chars: int,
    reader: DocumentReaderPort,
    analyzer: AiFdcAnalyzerPort,
) -> IngestionHandler:
    """Ensambla la cadena Chain of Responsibility de ingesta FDC."""
    head = SizeIntegrityHandler(max_bytes=max_bytes)
    (
        head.set_next(MimeExtensionHandler())
        .set_next(TextReadabilityHandler(reader=reader, min_chars=min_chars))
        .set_next(FdcStructureHandler())
        .set_next(GeminiUploadHandler(analyzer=analyzer))
    )
    return head
