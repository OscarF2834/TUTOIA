"""Pruebas unitarias para ConcordanceCalculator (Módulo 3B)."""
from datetime import datetime, timezone
from uuid import uuid4

from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.fdc_document import FdcType
from app.domain.entities.human_evaluation import (
    EvaluatorRole,
    HumanJuryEvaluation,
    HumanVerdict,
    PairedSessionRecord,
)
from app.domain.entities.rubric import RubricCriterion, RubricDefinition, compute_weighted_score
from app.domain.services.concordance_calculator import ConcordanceCalculator


def _rubric() -> RubricDefinition:
    return RubricDefinition(
        name="Rúbrica UTS",
        period="2026",
        criteria=[
            RubricCriterion("pertinencia", "Pertinencia", 0.30, ""),
            RubricCriterion("coherencia", "Coherencia", 0.25, ""),
            RubricCriterion("fundamentacion", "Fundamentación", 0.25, ""),
            RubricCriterion("metodologia", "Metodología", 0.20, ""),
        ],
    )


def _human_eval(
    session_id,
    scores: dict[str, float],
    verdict: HumanVerdict,
    role: EvaluatorRole = EvaluatorRole.JURADO_1,
) -> HumanJuryEvaluation:
    rubric = _rubric()
    return HumanJuryEvaluation(
        id=uuid4(),
        session_id=session_id,
        evaluator_name="Docente Prueba",
        evaluator_role=role,
        criteria_scores=scores,
        weighted_score=compute_weighted_score(scores, rubric),
        human_verdict=verdict,
        observations="",
        created_at=datetime.now(timezone.utc),
    )


def _record(
    aura_scores: dict[str, float],
    aura_verdict: str,
    human_evals: list[HumanJuryEvaluation],
    state: DefenseStateStatus = DefenseStateStatus.COMPLETED,
) -> PairedSessionRecord:
    rubric = _rubric()
    sid = human_evals[0].session_id if human_evals else uuid4()
    return PairedSessionRecord(
        session_id=sid,
        fdc_document_id=uuid4(),
        project_title="Proyecto UTS",
        fdc_type=FdcType.FDC_125,
        state=state,
        evaluated_at=datetime.now(timezone.utc),
        aura_score=compute_weighted_score(aura_scores, rubric),
        aura_verdict=aura_verdict,
        aura_criteria=aura_scores,
        human_evaluations=human_evals,
    )


def test_empty_records_returns_none_metrics() -> None:
    report = ConcordanceCalculator.calculate(records=[], rubric=_rubric())
    assert report.paired_sessions_count == 0
    assert report.mean_aura_score is None
    assert report.mean_human_score is None
    assert report.mae is None
    assert report.rmse is None
    assert report.mean_bias is None
    assert report.pearson_r is None
    assert report.verdict_agreement_rate is None
    assert report.criteria_comparison == []
    assert report.session_pairs == []


def test_single_session_returns_pearson_none() -> None:
    sid = uuid4()
    scores = {"pertinencia": 4.0, "coherencia": 4.0, "fundamentacion": 4.0, "metodologia": 4.0}
    rec = _record(scores, "APROBADO", [_human_eval(sid, scores, HumanVerdict.APROBADO)])

    report = ConcordanceCalculator.calculate(records=[rec], rubric=_rubric())
    assert report.paired_sessions_count == 1
    assert report.pearson_r is None
    assert report.mae == 0.0
    assert report.rmse == 0.0
    assert report.mean_bias == 0.0
    assert report.verdict_agreement_rate == 100.0


def test_zero_variance_human_scores_returns_pearson_none() -> None:
    s1, s2 = uuid4(), uuid4()
    h_scores = {"pertinencia": 4.0, "coherencia": 4.0, "fundamentacion": 4.0, "metodologia": 4.0}
    r1 = _record(
        {"pertinencia": 3.5, "coherencia": 3.5, "fundamentacion": 3.5, "metodologia": 3.5},
        "APROBADO",
        [_human_eval(s1, h_scores, HumanVerdict.APROBADO)],
    )
    r2 = _record(
        {"pertinencia": 4.5, "coherencia": 4.5, "fundamentacion": 4.5, "metodologia": 4.5},
        "APROBADO",
        [_human_eval(s2, h_scores, HumanVerdict.APROBADO)],
    )

    report = ConcordanceCalculator.calculate(records=[r1, r2], rubric=_rubric())
    assert report.paired_sessions_count == 2
    assert report.pearson_r is None
    assert report.mae == 0.5
    assert report.mean_bias == 0.0


def test_perfect_correlation_and_agreement() -> None:
    recs = []
    for val, aura_v, hum_v in [
        (2.5, "APLAZADO", HumanVerdict.APROBADO_CON_OBSERVACIONES),
        (3.5, "APROBADO", HumanVerdict.APROBADO),
        (4.5, "APROBADO", HumanVerdict.APROBADO),
    ]:
        sid = uuid4()
        scores = {"pertinencia": val, "coherencia": val, "fundamentacion": val, "metodologia": val}
        recs.append(_record(scores, aura_v, [_human_eval(sid, scores, hum_v)]))

    report = ConcordanceCalculator.calculate(records=recs, rubric=_rubric())
    assert report.paired_sessions_count == 3
    assert report.pearson_r == 1.0
    assert report.mae == 0.0
    assert report.rmse == 0.0
    assert report.mean_bias == 0.0
    assert report.verdict_agreement_rate == 100.0
    assert len(report.criteria_comparison) == 4


def test_positive_and_negative_bias_with_multi_jury_averaging() -> None:
    s1, s2 = uuid4(), uuid4()
    # Sesión 1: AURA = 4.0, Jurado 1 = 3.0 y Jurado 2 = 4.0 -> Promedio humano = 3.5 -> bias = +0.5
    r1 = _record(
        {"pertinencia": 4.0, "coherencia": 4.0, "fundamentacion": 4.0, "metodologia": 4.0},
        "APROBADO",
        [
            _human_eval(
                s1,
                {"pertinencia": 3.0, "coherencia": 3.0, "fundamentacion": 3.0, "metodologia": 3.0},
                HumanVerdict.APROBADO,
                EvaluatorRole.JURADO_1,
            ),
            _human_eval(
                s1,
                {"pertinencia": 4.0, "coherencia": 4.0, "fundamentacion": 4.0, "metodologia": 4.0},
                HumanVerdict.APROBADO,
                EvaluatorRole.JURADO_2,
            ),
        ],
    )
    # Sesión 2: AURA = 2.0, Humano = 3.0 -> bias = -1.0 -> mean_bias = (0.5 - 1.0) / 2 = -0.25
    r2 = _record(
        {"pertinencia": 2.0, "coherencia": 2.0, "fundamentacion": 2.0, "metodologia": 2.0},
        "APLAZADO",
        [
            _human_eval(
                s2,
                {"pertinencia": 3.0, "coherencia": 3.0, "fundamentacion": 3.0, "metodologia": 3.0},
                HumanVerdict.APROBADO,
            )
        ],
    )

    report = ConcordanceCalculator.calculate(records=[r1, r2], rubric=_rubric())
    assert report.paired_sessions_count == 2
    assert report.session_pairs[0].human_evaluations_count == 2
    assert report.session_pairs[0].human_score == 3.5
    assert report.session_pairs[0].score_diff == 0.5
    assert report.session_pairs[1].score_diff == -1.0
    assert report.mean_bias == -0.25
    assert report.mae == 0.75
    assert report.rmse == 0.7906
    assert report.verdict_agreement_rate == 50.0
    assert report.pearson_r == 1.0
