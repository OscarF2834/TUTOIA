"""Pruebas unitarias de consolidación y consulta de resultados finales V2 (Fase 5.4A)."""
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.application.dto.aura_v2_results_dtos import (
    build_v2_defense_results_view,
    deduplicate_feedback_items,
)
from app.application.use_cases.get_v2_defense_results import GetV2DefenseResultsUseCase
from app.application.use_cases.submit_defense_turn import SubmitDefenseTurnUseCase
from app.domain.entities.defense_enums import (
    DefenseStateStatus,
    InputMode,
    JuryProfile,
    Verdict,
)
from app.domain.entities.defense_session import (
    CriterionScoreDetail,
    DefenseSession,
    DefenseTurn,
    FinalDefenseSummary,
    PlannedQuestion,
    TurnRubricEvaluation,
)
from app.domain.entities.rubric import RubricCriterion, RubricDefinition, compute_weighted_score
from app.domain.exceptions.defense_exceptions import (
    DefenseSessionNotCompletedError,
    DefenseSessionNotFoundError,
)


class _StubRubricProvider:
    def __init__(self, rubric: RubricDefinition) -> None:
        self._rubric = rubric

    def get_rubric(self) -> RubricDefinition:
        return self._rubric


class _StubDefenseRepo:
    def __init__(self, sessions: dict, turns: dict) -> None:
        self._sessions = sessions
        self._turns = turns

    def get_session(self, session_id):
        return self._sessions.get(session_id)

    def list_turns(self, session_id):
        return list(self._turns.get(session_id, []))


def _uts_rubric() -> RubricDefinition:
    return RubricDefinition(
        name="Rúbrica UTS",
        period="2026-2",
        criteria=[
            RubricCriterion("pertinencia", "Pertinencia", 0.30, "Pertinencia de la respuesta."),
            RubricCriterion("coherencia", "Coherencia", 0.25, "Coherencia argumental."),
            RubricCriterion("fundamentacion", "Fundamentación", 0.25, "Sustento teórico y documental."),
            RubricCriterion("metodologia", "Metodología", 0.20, "Rigor metodológico."),
        ],
    )


def _make_turn(
    session_id,
    turn_number: int,
    q_idx: int,
    is_fu: bool,
    score: float,
    strengths: list[str],
    improvements: list[str],
    rubric: RubricDefinition,
) -> DefenseTurn:
    criteria = [
        CriterionScoreDetail(c.code, c.label, c.weight, score, f"Justificación {c.code}")
        for c in rubric.criteria
    ]
    return DefenseTurn(
        id=uuid4(),
        session_id=session_id,
        turn_number=turn_number,
        question_index=q_idx,
        is_follow_up=is_fu,
        thematic_axis="PROBLEMA_Y_FUNDAMENTACION",
        aura_question_text=f"Pregunta {q_idx} fu={is_fu}",
        student_transcript="Respuesta de prueba",
        input_mode=InputMode.AUDIO,
        rubric_scores=TurnRubricEvaluation(
            weighted_score=compute_weighted_score({c.code: score for c in rubric.criteria}, rubric),
            criteria=criteria,
            strengths=strengths,
            improvements=improvements,
        ),
        turn_feedback="Retroalimentación",
        needs_follow_up=False,
        latency_ms=10,
        created_at=datetime.now(timezone.utc),
    )


def test_deduplicate_feedback_preserves_order_and_never_invents_text() -> None:
    assert deduplicate_feedback_items([[], ["   ", ""]]) == []
    merged = deduplicate_feedback_items(
        [
            ["Buen dominio del problema.", "  "],
            ["buen dominio del problema.", "Uso claro de métricas."],
            ["Uso claro de métricas.", "Cierra con conclusiones sólidas."],
        ]
    )
    assert merged == [
        "Buen dominio del problema.",
        "Uso claro de métricas.",
        "Cierra con conclusiones sólidas.",
    ]


def test_consolidates_all_turns_and_preserves_current_follow_up_weighting() -> None:
    rubric = _uts_rubric()
    sid = uuid4()
    # Q0 main (2.0) + Q0 follow-up (4.0) + Q1 (4.0) + Q2 (4.0)
    # Algoritmo actual (promedio plano por turno): (2 + 4 + 4 + 4) / 4 = 3.50
    # Ponderación hipotética por pregunta principal: ((2+4)/2 + 4 + 4) / 3 = 3.67
    turns = [
        _make_turn(sid, 1, 0, False, 2.0, ["Fortaleza Q0 main"], ["Mejora Q0 main"], rubric),
        _make_turn(sid, 2, 0, True, 4.0, ["Fortaleza Q0 fu"], ["mejora q0 main"], rubric),
        _make_turn(sid, 3, 1, False, 4.0, ["Fortaleza Q1"], ["Mejora Q1"], rubric),
        _make_turn(sid, 4, 2, False, 4.0, ["Fortaleza Q2"], ["Mejora Q2"], rubric),
    ]

    class _LastEval:
        strengths = ["Fortaleza Q2"]
        improvements = ["Mejora Q2"]

    overall, summary = SubmitDefenseTurnUseCase._build_final_summary(turns, _LastEval(), rubric)
    assert overall == 3.50
    assert all(v == 3.50 for v in summary.criteria_averages.values())

    session = DefenseSession(
        id=sid,
        fdc_document_id=uuid4(),
        jury_profile=JuryProfile.ESTANDAR_UTS,
        state=DefenseStateStatus.COMPLETED,
        current_question_index=2,
        planned_questions=[
            PlannedQuestion(0, "PROBLEMA_Y_FUNDAMENTACION", "Q0", "F0"),
            PlannedQuestion(1, "METODOLOGIA_Y_DESARROLLO", "Q1", "F1"),
            PlannedQuestion(2, "RESULTADOS_Y_VALIDACION", "Q2", "F2"),
        ],
        custom_vocabulary=[],
        created_at=datetime.now(timezone.utc),
        overall_score=overall,
        final_summary=FinalDefenseSummary(
            verdict=Verdict.APROBADO,
            criteria_averages=summary.criteria_averages,
            strengths=summary.strengths,
            improvements=summary.improvements,
            closing_message=summary.closing_message,
            human_in_the_loop_notice=summary.human_in_the_loop_notice,
        ),
        completed_at=datetime.now(timezone.utc),
        experience_version="v2",
    )

    view = build_v2_defense_results_view(session, turns, rubric)
    assert view.total_turns_evaluated == 4
    assert view.total_questions == 3
    assert view.overall_score == 3.50
    assert view.strengths == ["Fortaleza Q0 main", "Fortaleza Q0 fu", "Fortaleza Q1", "Fortaleza Q2"]
    assert view.improvements == ["Mejora Q0 main", "Mejora Q1", "Mejora Q2"]


def test_get_v2_results_use_case_rejects_missing_v1_and_incomplete_sessions() -> None:
    rubric = _uts_rubric()
    v1_id = uuid4()
    active_id = uuid4()
    now = datetime.now(timezone.utc)
    base = dict(
        fdc_document_id=uuid4(),
        jury_profile=JuryProfile.ESTANDAR_UTS,
        current_question_index=0,
        planned_questions=[PlannedQuestion(0, "PROBLEMA_Y_FUNDAMENTACION", "Q0", "F0")],
        custom_vocabulary=[],
        created_at=now,
    )
    sessions = {
        v1_id: DefenseSession(id=v1_id, state=DefenseStateStatus.COMPLETED, experience_version="v1", **base),
        active_id: DefenseSession(id=active_id, state=DefenseStateStatus.AURA_SPEAKING, experience_version="v2", **base),
    }
    uc = GetV2DefenseResultsUseCase(_StubDefenseRepo(sessions, {}), _StubRubricProvider(rubric))

    with pytest.raises(DefenseSessionNotFoundError):
        uc.execute(uuid4())
    with pytest.raises(DefenseSessionNotFoundError):
        uc.execute(v1_id)
    with pytest.raises(DefenseSessionNotCompletedError):
        uc.execute(active_id)
