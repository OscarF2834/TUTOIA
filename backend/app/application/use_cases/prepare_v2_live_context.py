"""Caso de uso de solo lectura para preparar el contexto académico compacto de AURA Live."""
import logging
import time
from uuid import UUID

from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.fdc_document import FdcType
from app.domain.exceptions.defense_exceptions import (
    DefenseSessionNotFoundError,
    InvalidDefenseStateTransitionError,
)
from app.domain.exceptions.fdc_exceptions import (
    FdcDocumentNotFoundError,
    UnsupportedFdcTypeError,
)
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort
from app.domain.ports.repositories import (
    FdcAnalysisRepositoryPort,
    FdcDocumentRepositoryPort,
    ProjectRepositoryPort,
)
from app.domain.strategies.aura_v2_live_policy import (
    AuraV2LiveAcademicContext,
    AuraV2LiveCompletedContext,
    AuraV2LiveDocumentContext,
    AuraV2LiveTurnSnippet,
)

V2_EXPERIENCE_VERSION = "v2"
logger = logging.getLogger("tutoia.v2.live.context")


class PrepareV2LiveAcademicContextUseCase:
    """Valida una sesión V2 y construye su contexto académico compacto sin mutar estado."""

    def __init__(
        self,
        project_repo: ProjectRepositoryPort,
        document_repo: FdcDocumentRepositoryPort,
        analysis_repo: FdcAnalysisRepositoryPort,
        defense_repo: DefenseSessionRepositoryPort,
    ) -> None:
        self._project_repo = project_repo
        self._document_repo = document_repo
        self._analysis_repo = analysis_repo
        self._defense_repo = defense_repo

    def execute(self, session_id: UUID) -> AuraV2LiveAcademicContext:
        """Recupera proyecto, síntesis F-DC-125, eje y pregunta activa en solo lectura."""
        started = time.perf_counter()
        session = self._defense_repo.get_session(session_id)
        if session is None or session.experience_version != V2_EXPERIENCE_VERSION:
            raise DefenseSessionNotFoundError(
                message=f"No existe una sesión académica V2 autorizada con id '{session_id}'.",
                context={"session_id": str(session_id)},
            )
        if session.state == DefenseStateStatus.COMPLETED:
            raise InvalidDefenseStateTransitionError(
                message="La sesión académica V2 ya finalizó y no admite práctica en AURA Live.",
                context={"session_id": str(session_id), "state": session.state.value},
            )
        if (
            session.state not in (DefenseStateStatus.AURA_SPEAKING, DefenseStateStatus.LISTENING_STUDENT)
            or not session.planned_questions
            or not (0 <= session.current_question_index < len(session.planned_questions))
        ):
            raise InvalidDefenseStateTransitionError(
                message="La sesión académica V2 aún no está lista o se encuentra bloqueada en evaluación.",
                context={"session_id": str(session_id), "state": session.state.value},
            )

        document = self._document_repo.get(session.fdc_document_id)
        if document is None:
            raise FdcDocumentNotFoundError(
                message="No se encontró el documento F-DC-125 asociado a la sesión.",
                context={"document_id": str(session.fdc_document_id)},
            )
        if document.fdc_type != FdcType.FDC_125:
            raise UnsupportedFdcTypeError(
                message="AURA Live con contexto académico solo admite informes F-DC-125.",
                context={"document_id": str(document.id), "fdc_type": document.fdc_type.value},
            )

        project = self._project_repo.get(document.project_id)
        analysis = self._analysis_repo.get_by_document_id(document.id)
        if project is None or analysis is None:
            raise FdcDocumentNotFoundError(
                message="La sesión académica no cuenta con proyecto o síntesis F-DC-125 completos.",
                context={"document_id": str(document.id)},
            )

        turns = self._defense_repo.list_turns(session.id)
        current_q = session.current_question()
        active_prompt = session.active_prompt_text(turns)
        is_follow_up = session.is_current_prompt_follow_up(turns)
        syn = analysis.academic_synthesis

        snippets = tuple(
            AuraV2LiveTurnSnippet(
                turn_number=t.turn_number,
                question_index=t.question_index,
                thematic_axis=t.thematic_axis,
                is_follow_up=t.is_follow_up,
                question_asked=t.aura_question_text,
                student_answer_summary=t.student_transcript,
            )
            for t in turns[-4:]
        )

        prep_ms = max(0, int((time.perf_counter() - started) * 1000))
        ctx = AuraV2LiveAcademicContext(
            session_id=session.id,
            document_id=document.id,
            project_title=project.title,
            academic_program=project.academic_program,
            modality=project.modality.value,
            authors_greeting=project.formatted_authors_greeting(),
            is_team=project.is_team(),
            jury_profile=session.jury_profile.value,
            session_state=session.state.value,
            active_question_index=current_q.index,
            total_questions=len(session.planned_questions),
            active_thematic_axis=current_q.thematic_axis,
            active_question_text=active_prompt,
            active_source_section=current_q.source_section,
            is_follow_up=is_follow_up,
            central_problem=syn.central_problem,
            general_objective=syn.general_objective,
            specific_objectives=tuple(syn.specific_objectives),
            research_type_and_approach=syn.research_type_and_approach,
            phases_or_stages=tuple(syn.phases_or_stages),
            technologies_and_instruments=tuple(syn.technologies_and_instruments),
            validation_scope=syn.validation_scope or "",
            results_summary=syn.results_and_conclusions_summary or "",
            recent_turns=snippets,
            prep_latency_ms=prep_ms,
        )
        logger.info(
            "Contexto académico Live preparado | session_id=%s | jury=%s | q_idx=%d | is_follow_up=%s | history_turns=%d | prep_ms=%d",
            session.id,
            session.jury_profile.value,
            current_q.index,
            is_follow_up,
            len(snippets),
            prep_ms,
        )
        return ctx


class PrepareV2LiveDocumentContextUseCase:
    """Valida un F-DC-125 analizado y construye su contexto compacto en solo lectura."""

    def __init__(
        self,
        project_repo: ProjectRepositoryPort,
        document_repo: FdcDocumentRepositoryPort,
        analysis_repo: FdcAnalysisRepositoryPort,
    ) -> None:
        self._project_repo = project_repo
        self._document_repo = document_repo
        self._analysis_repo = analysis_repo

    def execute(self, document_id: UUID) -> AuraV2LiveDocumentContext:
        """Recupera proyecto y síntesis F-DC-125 sin re-analizar ni releer el PDF."""
        started = time.perf_counter()
        document = self._document_repo.get(document_id)
        if document is None:
            raise FdcDocumentNotFoundError(
                message=f"No existe el documento F-DC-125 '{document_id}'.",
                context={"document_id": str(document_id)},
            )
        if document.fdc_type != FdcType.FDC_125:
            raise UnsupportedFdcTypeError(
                message="AURA Live nativo solo admite informes finales en formato F-DC-125.",
                context={"document_id": str(document.id), "fdc_type": document.fdc_type.value},
            )
        project = self._project_repo.get(document.project_id)
        analysis = self._analysis_repo.get_by_document_id(document.id)
        if project is None or analysis is None:
            raise FdcDocumentNotFoundError(
                message="El documento F-DC-125 aún no tiene análisis completo disponible.",
                context={"document_id": str(document.id)},
            )
        syn = analysis.academic_synthesis
        prep_ms = max(0, int((time.perf_counter() - started) * 1000))
        ctx = AuraV2LiveDocumentContext(
            document_id=document.id,
            project_title=project.title,
            academic_program=project.academic_program,
            modality=project.modality.value,
            authors_greeting=project.formatted_authors_greeting(),
            is_team=project.is_team(),
            overall_coherence_level=analysis.overall_coherence_level,
            detected_gaps_count=len(analysis.detected_gaps),
            central_problem=syn.central_problem,
            general_objective=syn.general_objective,
            specific_objectives=tuple(syn.specific_objectives),
            research_type_and_approach=syn.research_type_and_approach,
            phases_or_stages=tuple(syn.phases_or_stages),
            technologies_and_instruments=tuple(syn.technologies_and_instruments),
            validation_scope=syn.validation_scope or "",
            results_summary=syn.results_and_conclusions_summary or "",
            prep_latency_ms=prep_ms,
        )
        logger.info(
            "Contexto documental Live preparado | document_id=%s | gaps=%d | prep_ms=%d",
            document.id,
            len(analysis.detected_gaps),
            prep_ms,
        )
        return ctx


class PrepareV2LiveCompletedContextUseCase:
    """Valida una sesión V2 finalizada y construye su contexto de cierre en solo lectura."""

    def __init__(
        self,
        project_repo: ProjectRepositoryPort,
        document_repo: FdcDocumentRepositoryPort,
        defense_repo: DefenseSessionRepositoryPort,
    ) -> None:
        self._project_repo = project_repo
        self._document_repo = document_repo
        self._defense_repo = defense_repo

    def execute(self, session_id: UUID) -> AuraV2LiveCompletedContext:
        """Retorna el mensaje de cierre oficial persistido sin exponer racionales internos."""
        started = time.perf_counter()
        session = self._defense_repo.get_session(session_id)
        if session is None or session.experience_version != V2_EXPERIENCE_VERSION:
            raise DefenseSessionNotFoundError(
                message=f"No existe una sesión académica V2 autorizada con id '{session_id}'.",
                context={"session_id": str(session_id)},
            )
        if session.state != DefenseStateStatus.COMPLETED or session.final_summary is None:
            raise InvalidDefenseStateTransitionError(
                message="La sesión académica V2 aún no ha finalizado.",
                context={"session_id": str(session_id), "state": session.state.value},
            )
        document = self._document_repo.get(session.fdc_document_id)
        project = self._project_repo.get(document.project_id) if document is not None else None
        if document is None or project is None:
            raise FdcDocumentNotFoundError(
                message="No se encontró el proyecto asociado a la sesión finalizada.",
                context={"document_id": str(session.fdc_document_id)},
            )
        prep_ms = max(0, int((time.perf_counter() - started) * 1000))
        ctx = AuraV2LiveCompletedContext(
            session_id=session.id,
            project_title=project.title,
            authors_greeting=project.formatted_authors_greeting(),
            is_team=project.is_team(),
            verdict=session.final_summary.verdict.value,
            closing_message=session.final_summary.closing_message,
            prep_latency_ms=prep_ms,
        )
        logger.info(
            "Contexto de cierre Live preparado | session_id=%s | verdict=%s | prep_ms=%d",
            session.id,
            ctx.verdict,
            prep_ms,
        )
        return ctx
