"""DTOs de aplicación y consolidación de solo lectura para resultados finales V2."""
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from app.domain.entities.defense_enums import DefenseStateStatus, JuryProfile, Verdict
from app.domain.entities.defense_session import DefenseSession, DefenseTurn
from app.domain.entities.rubric import RubricDefinition


def deduplicate_feedback_items(groups: list[list[str]]) -> list[str]:
    """Consolida observaciones reales de múltiples turnos preservando orden y sin inventar texto."""
    seen: set[str] = set()
    merged: list[str] = []
    for items in groups:
        for raw in items:
            clean = " ".join((raw or "").split())
            if not clean:
                continue
            key = clean.casefold()
            if key in seen:
                continue
            seen.add(key)
            merged.append(clean)
    return merged


@dataclass(frozen=True)
class V2ResultCriterionView:
    """Resumen consolidado de un criterio oficial de la rúbrica UTS."""

    code: str
    label: str
    weight: float
    average_score: float


@dataclass(frozen=True)
class V2DefenseResultsView:
    """Vista pública de solo lectura de resultados finales de una sesión V2 completada."""

    session_id: UUID
    document_id: UUID
    state: DefenseStateStatus
    jury_profile: JuryProfile
    total_questions: int
    total_turns_evaluated: int
    overall_score: float
    verdict: Verdict
    criteria: list[V2ResultCriterionView]
    criteria_averages: dict[str, float]
    strengths: list[str]
    improvements: list[str]
    closing_message: str
    human_in_the_loop_notice: str
    completed_at: datetime | None


def build_v2_defense_results_view(
    session: DefenseSession,
    turns: list[DefenseTurn],
    rubric: RubricDefinition,
) -> V2DefenseResultsView:
    """Proyecta resultados persistidos consolidando fortalezas y mejoras de todos los turnos."""
    summary = session.final_summary
    assert summary is not None and session.overall_score is not None

    criteria_views = [
        V2ResultCriterionView(
            code=c.code,
            label=c.label,
            weight=c.weight,
            average_score=float(summary.criteria_averages.get(c.code, 0.0)),
        )
        for c in rubric.criteria
    ]
    consolidated_strengths = deduplicate_feedback_items(
        [*[t.rubric_scores.strengths for t in turns], list(summary.strengths)]
    )
    consolidated_improvements = deduplicate_feedback_items(
        [*[t.rubric_scores.improvements for t in turns], list(summary.improvements)]
    )

    return V2DefenseResultsView(
        session_id=session.id,
        document_id=session.fdc_document_id,
        state=session.state,
        jury_profile=session.jury_profile,
        total_questions=len(session.planned_questions),
        total_turns_evaluated=len(turns),
        overall_score=session.overall_score,
        verdict=summary.verdict,
        criteria=criteria_views,
        criteria_averages=dict(summary.criteria_averages),
        strengths=consolidated_strengths,
        improvements=consolidated_improvements,
        closing_message=summary.closing_message,
        human_in_the_loop_notice=summary.human_in_the_loop_notice,
        completed_at=session.completed_at,
    )
