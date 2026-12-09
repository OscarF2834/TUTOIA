"""Entidades puras y cálculo ponderado de la rúbrica institucional UTS."""
from dataclasses import dataclass

from app.domain.entities.defense_enums import Verdict


@dataclass(frozen=True)
class RubricCriterion:
    """Criterio individual de evaluación con peso porcentual."""

    code: str
    label: str
    weight: float
    descriptor: str


@dataclass(frozen=True)
class RubricDefinition:
    """Rúbrica institucional parametrizada para sustentación de grado."""

    name: str
    period: str
    criteria: list[RubricCriterion]


def compute_weighted_score(scores_by_code: dict[str, float], rubric: RubricDefinition) -> float:
    """Calcula la nota ponderada (0.0 a 5.0) según pesos de la rúbrica."""
    total = 0.0
    for criterion in rubric.criteria:
        raw = float(scores_by_code.get(criterion.code, 0.0))
        clamped = max(0.0, min(5.0, raw))
        total += clamped * criterion.weight
    return round(total, 2)


def resolve_uts_verdict(score: float) -> Verdict:
    """Asigna concepto UTS: >=3.0 APROBADO, >1.0 y <3.0 APLAZADO, <=1.0 NO_APROBADO."""
    if score >= 3.0:
        return Verdict.APROBADO
    if score > 1.0:
        return Verdict.APLAZADO
    return Verdict.NO_APROBADO


_VERDICT_LABELS: dict[Verdict, str] = {
    Verdict.APROBADO: "APROBADO",
    Verdict.APLAZADO: "APLAZADO",
    Verdict.NO_APROBADO: "NO APROBADO",
}

_CLOSING_TEMPLATES: dict[Verdict, tuple[str, str]] = {
    Verdict.APROBADO: (
        "Excelente cierre, {name}. Has concluido tu sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Como siguientes pasos, revisa en pantalla el desglose por criterios y tus oportunidades de mejora, descarga el acta oficial en PDF o Word, y compártela con el jurado docente UTS para el registro del concepto definitivo.",
        "Excelente cierre, {name}. Han concluido su sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Como siguientes pasos, revisen en pantalla el desglose por criterios y sus oportunidades de mejora, descarguen el acta oficial en PDF o Word, y compártanla con el jurado docente UTS para el registro del concepto definitivo.",
    ),
    Verdict.APLAZADO: (
        "Buen esfuerzo, {name}. Has concluido tu sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Como siguientes pasos, revisa las oportunidades de mejora en pantalla, descarga el acta oficial en PDF o Word para ajustar el proyecto con tu director, y valida estas observaciones con el jurado docente UTS antes de presentar una nueva práctica.",
        "Buen esfuerzo, {name}. Han concluido su sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Como siguientes pasos, revisen las oportunidades de mejora en pantalla, descarguen el acta oficial en PDF o Word para ajustar el proyecto con su director, y validen estas observaciones con el jurado docente UTS antes de presentar una nueva práctica.",
    ),
    Verdict.NO_APROBADO: (
        "Gracias por tu participación, {name}. Has concluido tu sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Como siguientes pasos, descarga el acta oficial en PDF o Word, revisa en detalle cada criterio y las oportunidades de mejora junto con tu director de proyecto, y solicita retroalimentación al jurado docente UTS antes de un nuevo simulacro.",
        "Gracias por su participación, {name}. Han concluido su sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Como siguientes pasos, descarguen el acta oficial en PDF o Word, revisen en detalle cada criterio y las oportunidades de mejora junto con su director de proyecto, y soliciten retroalimentación al jurado docente UTS antes de un nuevo simulacro.",
    ),
}


def build_defense_closing_message(
    verdict: Verdict,
    overall_score: float,
    student_name: str = "estudiante",
    is_team: bool = False,
) -> str:
    """Genera el mensaje oral y escrito de cierre con nota preliminar y pasos a seguir."""
    singular, plural = _CLOSING_TEMPLATES[verdict]
    template = plural if is_team else singular
    return template.format(
        name=student_name.strip() or "estudiante",
        score=overall_score,
        verdict_label=_VERDICT_LABELS[verdict],
    )
