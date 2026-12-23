"""Contenedor de composición de casos de uso, fachadas y ciclo de vida (V1 y V2)."""
from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.application.facades.aura_v2_facade import AuraV2Facade
from app.application.facades.aura_v2_session_facade import AuraV2SessionFacade
from app.application.facades.fdc_ingestion_facade import FdcIngestionFacade
from app.application.facades.sustentacion_facade import SustentacionFacade
from app.application.facades.validation_history_facade import ValidationHistoryFacade
from app.application.observers.event_bus import InMemoryEventBus
from app.application.pipelines.fdc_ingestion.base_handler import IngestionHandler
from app.application.use_cases.create_defense_session import CreateDefenseSessionUseCase
from app.application.use_cases.export_concordance_csv import ExportConcordanceCsvUseCase
from app.application.use_cases.export_defense_acta import ExportDefenseActaUseCase
from app.application.use_cases.get_concordance_report import GetConcordanceReportUseCase
from app.application.use_cases.get_defense_session import GetDefenseSessionUseCase
from app.application.use_cases.get_fdc_analysis import GetFdcAnalysisUseCase
from app.application.use_cases.ingest_and_analyze_fdc import IngestAndAnalyzeFdcUseCase
from app.application.use_cases.list_defense_history import ListDefenseHistoryUseCase
from app.application.use_cases.prepare_v2_live_context import (
    PrepareV2LiveAcademicContextUseCase,
    PrepareV2LiveCompletedContextUseCase,
    PrepareV2LiveDocumentContextUseCase,
)
from app.application.use_cases.record_human_evaluation import RecordHumanEvaluationUseCase
from app.application.use_cases.submit_defense_turn import SubmitDefenseTurnUseCase
from app.application.use_cases.synthesize_aura_speech import SynthesizeAuraSpeechUseCase
from app.core.settings import Settings
from app.core.v1_adapter_builders import (
    build_v1_dialog_adapter,
    build_v1_event_bus,
    build_v1_fdc_analyzer,
    build_v1_fdc_pipeline,
    build_v1_stt_adapter,
    build_v1_tts_adapter,
)
from app.core.v2_container_wiring import (
    build_aura_v2_facade,
    build_aura_v2_session_facade,
    build_v2_dialog_adapter,
    build_v2_rate_limiter,
    build_v2_session_planner,
    build_v2_tts_adapter,
    close_v2_tts_resources,
)
from app.infrastructure.adapters.fallback_defense_dialog_adapter import (
    FallbackDefenseDialogAdapter,
)
from app.infrastructure.adapters.heuristic_defense_dialog_adapter import (
    HeuristicDefenseDialogAdapter,
)
from app.domain.ports.acta_builder_port import ActaBuilderFactoryPort
from app.domain.ports.ai_fdc_analyzer_port import AiFdcAnalyzerPort
from app.domain.ports.aura_v2_live_port import AuraV2LiveGatewayPort
from app.domain.ports.aura_v2_ports import V2RateLimiterPort, V2SessionPlannerPort
from app.domain.ports.defense_ai_ports import DefenseAiDialogPort, SpeechSttPort, SpeechTtsPort
from app.domain.ports.rubric_provider_port import RubricProviderPort
from app.domain.strategies.fdc_analysis_strategy import FdcAnalysisStrategy
from app.infrastructure.adapters.document_reader_adapter import DocumentReaderAdapter
from app.infrastructure.adapters.gemini_v2_live_adapter import (
    GeminiV2LiveGatewayAdapter,
    MockV2LiveGatewayAdapter,
)
from app.infrastructure.adapters.json_rubric_provider_adapter import JsonRubricProviderAdapter
from app.infrastructure.builders.acta_builder_factory import ActaBuilderFactory
from app.infrastructure.db import models  # noqa: F401
from app.infrastructure.db.base import Base
from app.infrastructure.db.schema_migrations import ensure_defense_session_v2_columns
from app.infrastructure.db.repositories.sqlalchemy_defense_repository import (
    SqlAlchemyDefenseRepository,
)
from app.infrastructure.db.repositories.sqlalchemy_fdc_repositories import (
    SqlAlchemyFdcAnalysisRepository,
    SqlAlchemyFdcDocumentRepository,
    SqlAlchemyProjectRepository,
    SqlAlchemyUnitOfWork,
)
from app.infrastructure.db.repositories.sqlalchemy_validation_repository import (
    SqlAlchemyValidationRepository,
)
from app.infrastructure.db.session import build_engine
from app.infrastructure.storage.local_file_storage import LocalFileStorage


class Container:
    """Coordina repositorios, pipelines, fachadas y liberación ordenada de recursos."""

    def __init__(
        self,
        settings: Settings,
        analyzer: AiFdcAnalyzerPort | None = None,
        engine: Engine | None = None,
        dialog_adapter: DefenseAiDialogPort | None = None,
        tts_adapter: SpeechTtsPort | None = None,
        stt_adapter: SpeechSttPort | None = None,
        rubric_provider: RubricProviderPort | None = None,
        acta_builder_factory: ActaBuilderFactoryPort | None = None,
        v2_tts_adapter: SpeechTtsPort | None = None,
        v2_rate_limiter: V2RateLimiterPort | None = None,
        v2_session_planner: V2SessionPlannerPort | None = None,
        v2_dialog_adapter: DefenseAiDialogPort | None = None,
        v2_live_gateway: AuraV2LiveGatewayPort | None = None,
    ) -> None:
        self.settings = settings
        self.engine = engine or build_engine(settings.DATABASE_URL)
        self.session_factory = sessionmaker(
            bind=self.engine,
            autoflush=False,
            expire_on_commit=False,
        )
        self.storage = LocalFileStorage(settings.FDC_STORAGE_DIR)
        self.reader = DocumentReaderAdapter()
        self.analyzer = self._build_analyzer(settings, analyzer)
        self.rubric_provider: RubricProviderPort = rubric_provider or JsonRubricProviderAdapter(
            settings.RUBRICS_DIR / "rubrica_uts.json"
        )
        self.event_bus = self._build_event_bus()
        self.dialog_adapter: DefenseAiDialogPort = self._build_dialog_adapter(
            settings,
            dialog_adapter,
            self.event_bus,
        )
        self.tts_adapter: SpeechTtsPort = self._build_tts_adapter(settings, tts_adapter)
        self.stt_adapter: SpeechSttPort = build_v1_stt_adapter(settings, stt_adapter)
        self.acta_builder_factory: ActaBuilderFactoryPort = acta_builder_factory or ActaBuilderFactory()
        self.v2_tts_adapter: SpeechTtsPort = build_v2_tts_adapter(settings, v2_tts_adapter)
        self.v2_rate_limiter: V2RateLimiterPort = build_v2_rate_limiter(settings, v2_rate_limiter)
        self.v2_session_planner: V2SessionPlannerPort = build_v2_session_planner(settings, v2_session_planner)
        if v2_dialog_adapter is not None:
            self.v2_dialog_adapter: DefenseAiDialogPort = v2_dialog_adapter
        elif dialog_adapter is not None and not isinstance(
            dialog_adapter,
            (FallbackDefenseDialogAdapter, HeuristicDefenseDialogAdapter),
        ):
            self.v2_dialog_adapter = dialog_adapter
        else:
            self.v2_dialog_adapter = build_v2_dialog_adapter(settings)
        self.v2_live_gateway_override: AuraV2LiveGatewayPort | None = v2_live_gateway

    @staticmethod
    def _build_dialog_adapter(
        settings: Settings,
        dialog_adapter: DefenseAiDialogPort | None,
        event_bus: InMemoryEventBus,
    ) -> DefenseAiDialogPort:
        return build_v1_dialog_adapter(settings, dialog_adapter, event_bus)

    @staticmethod
    def _build_tts_adapter(
        settings: Settings,
        tts_adapter: SpeechTtsPort | None,
    ) -> SpeechTtsPort:
        return build_v1_tts_adapter(settings, tts_adapter)

    @staticmethod
    def _build_analyzer(
        settings: Settings,
        analyzer: AiFdcAnalyzerPort | None,
    ) -> AiFdcAnalyzerPort:
        return build_v1_fdc_analyzer(settings, analyzer)

    @staticmethod
    def _build_event_bus() -> InMemoryEventBus:
        return build_v1_event_bus()

    def init_db(self) -> None:
        """Crea las tablas registradas y aplica migraciones incrementales V2."""
        Base.metadata.create_all(bind=self.engine)
        ensure_defense_session_v2_columns(self.engine)

    def close(self) -> None:
        """Libera ejecutores y recursos gestionados durante el apagado de la aplicación."""
        close_v2_tts_resources(self.v2_tts_adapter)

    def build_pipeline(self, _strategy: FdcAnalysisStrategy) -> IngestionHandler:
        """Construye la cadena Chain of Responsibility de ingesta FDC."""
        return build_v1_fdc_pipeline(
            max_bytes=self.settings.fdc_max_upload_bytes,
            min_chars=self.settings.FDC_MIN_TEXT_CHARS,
            reader=self.reader,
            analyzer=self.analyzer,
        )

    def fdc_facade(self, session: Session) -> FdcIngestionFacade:
        """Construye FdcIngestionFacade con repositorios ligados a la sesión."""
        project_repo = SqlAlchemyProjectRepository(session)
        document_repo = SqlAlchemyFdcDocumentRepository(session)
        analysis_repo = SqlAlchemyFdcAnalysisRepository(session)
        uow = SqlAlchemyUnitOfWork(session)
        ingest_uc = IngestAndAnalyzeFdcUseCase(
            pipeline_builder=self.build_pipeline,
            storage=self.storage,
            analyzer=self.analyzer,
            project_repo=project_repo,
            document_repo=document_repo,
            analysis_repo=analysis_repo,
            uow=uow,
            event_bus=self.event_bus,
        )
        get_uc = GetFdcAnalysisUseCase(
            project_repo=project_repo,
            document_repo=document_repo,
            analysis_repo=analysis_repo,
        )
        return FdcIngestionFacade(ingest_use_case=ingest_uc, get_use_case=get_uc)

    def defense_facade(self, session: Session) -> SustentacionFacade:
        """Construye SustentacionFacade del Módulo 2 con repositorios ligados a la sesión."""
        project_repo = SqlAlchemyProjectRepository(session)
        document_repo = SqlAlchemyFdcDocumentRepository(session)
        analysis_repo = SqlAlchemyFdcAnalysisRepository(session)
        defense_repo = SqlAlchemyDefenseRepository(session)
        uow = SqlAlchemyUnitOfWork(session)
        return SustentacionFacade(
            create_uc=CreateDefenseSessionUseCase(
                project_repo=project_repo,
                document_repo=document_repo,
                analysis_repo=analysis_repo,
                defense_repo=defense_repo,
                dialog_port=self.dialog_adapter,
                uow=uow,
                event_bus=self.event_bus,
            ),
            get_uc=GetDefenseSessionUseCase(defense_repo=defense_repo),
            tts_uc=SynthesizeAuraSpeechUseCase(
                defense_repo=defense_repo,
                tts_port=self.tts_adapter,
                uow=uow,
            ),
            submit_turn_uc=SubmitDefenseTurnUseCase(
                project_repo=project_repo,
                document_repo=document_repo,
                analysis_repo=analysis_repo,
                defense_repo=defense_repo,
                rubric_provider=self.rubric_provider,
                dialog_port=self.dialog_adapter,
                stt_port=self.stt_adapter,
                uow=uow,
                event_bus=self.event_bus,
                min_words=self.settings.DEFENSE_MIN_WORDS,
            ),
            export_acta_uc=ExportDefenseActaUseCase(
                project_repo=project_repo,
                document_repo=document_repo,
                defense_repo=defense_repo,
                rubric_provider=self.rubric_provider,
                builder_factory=self.acta_builder_factory,
            ),
        )

    def validation_facade(self, session: Session) -> ValidationHistoryFacade:
        """Construye ValidationHistoryFacade del Módulo 3B acoplada a la sesión."""
        defense_repo = SqlAlchemyDefenseRepository(session)
        validation_repo = SqlAlchemyValidationRepository(session)
        uow = SqlAlchemyUnitOfWork(session)
        get_concordance_uc = GetConcordanceReportUseCase(
            validation_repo=validation_repo,
            rubric_provider=self.rubric_provider,
        )
        return ValidationHistoryFacade(
            list_history_uc=ListDefenseHistoryUseCase(
                defense_repo=defense_repo,
                validation_repo=validation_repo,
            ),
            record_eval_uc=RecordHumanEvaluationUseCase(
                defense_repo=defense_repo,
                validation_repo=validation_repo,
                rubric_provider=self.rubric_provider,
                uow=uow,
                event_bus=self.event_bus,
            ),
            get_concordance_uc=get_concordance_uc,
            export_csv_uc=ExportConcordanceCsvUseCase(get_concordance_uc=get_concordance_uc),
        )

    def aura_v2_facade(self) -> AuraV2Facade:
        """Construye AuraV2Facade aislada para TutoIA V2."""
        return build_aura_v2_facade(tts_port=self.v2_tts_adapter, rate_limiter=self.v2_rate_limiter)

    def build_v2_live_gateway(self) -> AuraV2LiveGatewayPort:
        """Retorna el gateway Live experimental (mock si V2_LIVE_USE_MOCK=true o Gemini Live)."""
        if self.v2_live_gateway_override is not None:
            return self.v2_live_gateway_override
        if self.settings.V2_LIVE_USE_MOCK:
            return MockV2LiveGatewayAdapter()
        return GeminiV2LiveGatewayAdapter(api_key=self.settings.GEMINI_API_KEY)

    def prepare_v2_live_context_uc(self, session: Session) -> PrepareV2LiveAcademicContextUseCase:
        """Construye el caso de uso de solo lectura para contexto académico V2 en AURA Live."""
        return PrepareV2LiveAcademicContextUseCase(
            project_repo=SqlAlchemyProjectRepository(session),
            document_repo=SqlAlchemyFdcDocumentRepository(session),
            analysis_repo=SqlAlchemyFdcAnalysisRepository(session),
            defense_repo=SqlAlchemyDefenseRepository(session),
        )

    def prepare_v2_live_document_context_uc(
        self,
        session: Session,
    ) -> PrepareV2LiveDocumentContextUseCase:
        """Construye el caso de uso de solo lectura para contexto documental F-DC-125 en Live."""
        return PrepareV2LiveDocumentContextUseCase(
            project_repo=SqlAlchemyProjectRepository(session),
            document_repo=SqlAlchemyFdcDocumentRepository(session),
            analysis_repo=SqlAlchemyFdcAnalysisRepository(session),
        )

    def prepare_v2_live_completed_context_uc(
        self,
        session: Session,
    ) -> PrepareV2LiveCompletedContextUseCase:
        """Construye el caso de uso de solo lectura para cierre de sustentación V2 en Live."""
        return PrepareV2LiveCompletedContextUseCase(
            project_repo=SqlAlchemyProjectRepository(session),
            document_repo=SqlAlchemyFdcDocumentRepository(session),
            defense_repo=SqlAlchemyDefenseRepository(session),
        )

    def aura_v2_session_facade(self, session: Session) -> AuraV2SessionFacade:
        """Construye AuraV2SessionFacade acoplada a la sesión DB."""
        return build_aura_v2_session_facade(
            session,
            rubric_provider=self.rubric_provider,
            planner_port=self.v2_session_planner,
            dialog_port=self.v2_dialog_adapter,
            stt_port=self.stt_adapter,
            max_audio_bytes=self.settings.defense_max_audio_bytes,
            min_words=self.settings.DEFENSE_MIN_WORDS,
            tts_port=self.v2_tts_adapter,
            rate_limiter=self.v2_rate_limiter,
            event_bus=self.event_bus,
            default_max_follow_ups=self.settings.V2_MAX_FOLLOW_UPS_PER_QUESTION,
            preparing_ttl_seconds=self.settings.V2_SESSION_PREPARING_TTL_SECONDS,
            turn_evaluation_ttl_seconds=self.settings.V2_TURN_EVALUATION_TTL_SECONDS,
            session_factory=self.session_factory,
        )
