"""DTOs de aplicación para la creación y consulta de sesiones de sustentación V2."""
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from app.domain.entities.defense_enums import DefenseStateStatus, JuryProfile
from app.domain.entities.defense_session import DefenseSession, DefenseTurn
from app.domain.entities.rubric import RubricDefinition


@dataclass(frozen=True)
class CreateV2DefenseSessionCommand:
    """Comando para inicializar una sesión V2 reutilizando un F-DC-125 ya analizado."""

    document_id: UUID
    jury_profile: JuryProfile = JuryProfile.ESTANDAR_UTS
    max_follow_ups_per_question: int | None = None
    idempotency_key: str | None = None


@dataclass(frozen=True)
class V2PublicActiveQuestion:
    """Vista pública de la pregunta activa (sin revelar preguntas futuras ni criterios internos)."""

    index: int
    thematic_axis: str
    question_text: str
    source_section: str
    is_follow_up: bool


@dataclass(frozen=True)
class V2PublicCriterion:
    """Resumen público de cada uno de los 4 criterios de la rúbrica institucional UTS."""

    code: str
    label: str
    weight: float


@dataclass(frozen=True)
class V2DefenseSessionView:
    """Vista pública segura de una sesión de sustentación V2."""

    session_id: UUID
    document_id: UUID
    experience_version: str
    jury_profile: JuryProfile
    state: DefenseStateStatus
    current_question_index: int
    total_questions: int
    max_follow_ups_per_question: int
    active_question: V2PublicActiveQuestion | None
    evaluation_criteria: list[V2PublicCriterion]
    custom_vocabulary: list[str]
    idempotent_reused: bool
    ai_fallback_used: bool
    planning_model_used: str
    created_at: datetime
    completed_at: datetime | None


def build_v2_session_view(
    session: DefenseSession,
    turns: list[DefenseTurn],
    rubric: RubricDefinition,
    *,
    idempotent_reused: bool = False,
    ai_fallback_used: bool | None = None,
    planning_model_used: str | None = None,
) -> V2DefenseSessionView:
    """Proyecta una DefenseSession V2 a su vista pública sin exponer preguntas futuras."""
    active_question: V2PublicActiveQuestion | None = None
    if (
        session.state != DefenseStateStatus.COMPLETED
        and session.planned_questions
        and 0 <= session.current_question_index < len(session.planned_questions)
    ):
        current_q = session.current_question()
        active_question = V2PublicActiveQuestion(
            index=current_q.index,
            thematic_axis=current_q.thematic_axis,
            question_text=session.active_prompt_text(turns),
            source_section=current_q.source_section,
            is_follow_up=session.is_current_prompt_follow_up(turns),
        )
    resolved_fallback = session.ai_fallback_used if ai_fallback_used is None else ai_fallback_used
    resolved_model = session.planning_model_used if planning_model_used is None else planning_model_used
    return V2DefenseSessionView(
        session_id=session.id,
        document_id=session.fdc_document_id,
        experience_version=session.experience_version,
        jury_profile=session.jury_profile,
        state=session.state,
        current_question_index=session.current_question_index,
        total_questions=len(session.planned_questions),
        max_follow_ups_per_question=session.max_follow_ups_per_question,
        active_question=active_question,
        evaluation_criteria=[
            V2PublicCriterion(code=c.code, label=c.label, weight=c.weight)
            for c in rubric.criteria
        ],
        custom_vocabulary=list(session.custom_vocabulary),
        idempotent_reused=idempotent_reused,
        ai_fallback_used=resolved_fallback,
        planning_model_used=resolved_model,
        created_at=session.created_at,
        completed_at=session.completed_at,
    )
