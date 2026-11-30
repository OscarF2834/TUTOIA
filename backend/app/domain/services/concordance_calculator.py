"""Servicio de dominio puro para métricas de concordancia AURA vs. Jurado Humano."""
from collections import Counter
import math

from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.human_evaluation import (
    ConcordanceReport,
    CriterionConcordance,
    HumanJuryEvaluation,
    HumanVerdict,
    PairedSessionRecord,
    SessionConcordancePair,
)
from app.domain.entities.rubric import RubricDefinition


def _normalize_verdict(verdict: str) -> str:
    """Homologa APLAZADO (escala AURA) con APROBADO_CON_OBSERVACIONES (escala docente)."""
    clean = verdict.strip().upper()
    if clean == "APLAZADO":
        return HumanVerdict.APROBADO_CON_OBSERVACIONES.value
    return clean


def _consolidate_human_verdict(
    evaluations: list[HumanJuryEvaluation],
    avg_human_score: float,
) -> str:
    """Resuelve veredicto humano único: mayoría simple o umbral si hay empate."""
    if len(evaluations) == 1:
        return evaluations[0].human_verdict.value
    counts = Counter(e.human_verdict.value for e in evaluations)
    top_count = max(counts.values())
    winners = [verdict for verdict, qty in counts.items() if qty == top_count]
    if len(winners) == 1:
        return winners[0]
    if avg_human_score >= 3.0:
        return HumanVerdict.APROBADO.value
    if avg_human_score > 1.0:
        return HumanVerdict.APROBADO_CON_OBSERVACIONES.value
    return HumanVerdict.NO_APROBADO.value


def _compute_pearson(xs: list[float], ys: list[float]) -> float | None:
    """Calcula correlación de Pearson r; retorna None si n < 2 o varianza cero."""
    n = len(xs)
    if n < 2:
        return None
    mean_x = sum(xs) / n
    mean_y = sum(ys) / n
    cov = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys))
    var_x = sum((x - mean_x) ** 2 for x in xs)
    var_y = sum((y - mean_y) ** 2 for y in ys)
    denom = math.sqrt(var_x * var_y)
    if math.isclose(denom, 0.0, abs_tol=1e-12):
        return None
    r = max(-1.0, min(1.0, cov / denom))
    return round(r, 4)


class ConcordanceCalculator:
    """Calcula concordancia estadística AURA vs. Jurado Humano con librería estándar."""

    @staticmethod
    def calculate(
        records: list[PairedSessionRecord],
        rubric: RubricDefinition,
    ) -> ConcordanceReport:
        valid = [
            rec
            for rec in records
            if rec.state == DefenseStateStatus.COMPLETED
            and rec.aura_score is not None
            and len(rec.human_evaluations) >= 1
        ]
        if not valid:
            return ConcordanceReport(
                paired_sessions_count=0,
                mean_aura_score=None,
                mean_human_score=None,
                mae=None,
                rmse=None,
                mean_bias=None,
                pearson_r=None,
                verdict_agreement_rate=None,
                criteria_comparison=[],
                session_pairs=[],
            )

        aura_scores: list[float] = []
        human_scores: list[float] = []
        agreement_count = 0
        pairs: list[SessionConcordancePair] = []
        raw_pairs_criteria: list[tuple[dict[str, float], dict[str, float]]] = []

        for rec in valid:
            raw_aura = float(rec.aura_score)
            raw_human = sum(e.weighted_score for e in rec.human_evaluations) / len(rec.human_evaluations)
            aura_scores.append(raw_aura)
            human_scores.append(raw_human)

            aura_crit_raw: dict[str, float] = {}
            human_crit_raw: dict[str, float] = {}
            for criterion in rubric.criteria:
                code = criterion.code
                if code in rec.aura_criteria:
                    aura_crit_raw[code] = float(rec.aura_criteria[code])
                human_vals = [
                    float(e.criteria_scores[code])
                    for e in rec.human_evaluations
                    if code in e.criteria_scores
                ]
                if human_vals:
                    human_crit_raw[code] = sum(human_vals) / len(human_vals)
            raw_pairs_criteria.append((aura_crit_raw, human_crit_raw))

            aura_verdict = (rec.aura_verdict or "").strip().upper()
            human_verdict = _consolidate_human_verdict(rec.human_evaluations, raw_human)
            agreed = _normalize_verdict(aura_verdict) == _normalize_verdict(human_verdict)
            if agreed:
                agreement_count += 1

            pairs.append(
                SessionConcordancePair(
                    session_id=rec.session_id,
                    fdc_document_id=rec.fdc_document_id,
                    project_title=rec.project_title,
                    fdc_type=rec.fdc_type,
                    evaluated_at=rec.evaluated_at,
                    human_evaluations_count=len(rec.human_evaluations),
                    aura_score=round(raw_aura, 2),
                    human_score=round(raw_human, 2),
                    score_diff=round(raw_aura - raw_human, 2),
                    aura_verdict=aura_verdict,
                    human_verdict=human_verdict,
                    verdict_agreement=agreed,
                    aura_criteria={k: round(v, 2) for k, v in aura_crit_raw.items()},
                    human_criteria={k: round(v, 2) for k, v in human_crit_raw.items()},
                )
            )

        n = len(valid)
        diffs = [a - h for a, h in zip(aura_scores, human_scores)]
        mae = round(sum(abs(d) for d in diffs) / n, 4)
        rmse = round(math.sqrt(sum(d * d for d in diffs) / n), 4)
        mean_bias = round(sum(diffs) / n, 4)
        pearson_r = _compute_pearson(aura_scores, human_scores)
        agreement_rate = round((agreement_count / n) * 100.0, 2)

        criteria_comparison = ConcordanceCalculator._build_criteria_comparison(
            rubric=rubric,
            raw_pairs_criteria=raw_pairs_criteria,
        )

        return ConcordanceReport(
            paired_sessions_count=n,
            mean_aura_score=round(sum(aura_scores) / n, 2),
            mean_human_score=round(sum(human_scores) / n, 2),
            mae=mae,
            rmse=rmse,
            mean_bias=mean_bias,
            pearson_r=pearson_r,
            verdict_agreement_rate=agreement_rate,
            criteria_comparison=criteria_comparison,
            session_pairs=pairs,
        )

    @staticmethod
    def _build_criteria_comparison(
        rubric: RubricDefinition,
        raw_pairs_criteria: list[tuple[dict[str, float], dict[str, float]]],
    ) -> list[CriterionConcordance]:
        comparison: list[CriterionConcordance] = []
        for criterion in rubric.criteria:
            code = criterion.code
            paired_vals = [
                (aura_c[code], human_c[code])
                for aura_c, human_c in raw_pairs_criteria
                if code in aura_c and code in human_c
            ]
            if not paired_vals:
                continue
            count = len(paired_vals)
            mean_aura = sum(a for a, _ in paired_vals) / count
            mean_human = sum(h for _, h in paired_vals) / count
            crit_mae = sum(abs(a - h) for a, h in paired_vals) / count
            crit_bias = sum(a - h for a, h in paired_vals) / count
            comparison.append(
                CriterionConcordance(
                    code=code,
                    label=criterion.label,
                    weight=criterion.weight,
                    mean_aura_score=round(mean_aura, 2),
                    mean_human_score=round(mean_human, 2),
                    mae=round(crit_mae, 4),
                    mean_bias=round(crit_bias, 4),
                )
            )
        return comparison
