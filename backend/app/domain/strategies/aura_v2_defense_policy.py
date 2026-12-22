"""Política académica exclusiva de TutoIA V2: exactamente 3 preguntas principales sobre F-DC-125."""
from dataclasses import dataclass

from app.domain.entities.defense_enums import JuryProfile, Verdict
from app.domain.entities.project import Project
from app.domain.strategies.jury_profile_strategy import JuryProfileStrategy

V2_MAIN_QUESTION_COUNT = 3

V2_THEMATIC_AXES: tuple[str, str, str] = (
    "PROBLEMA_Y_FUNDAMENTACION",
    "METODOLOGIA_Y_DESARROLLO",
    "RESULTADOS_Y_VALIDACION",
)


@dataclass(frozen=True)
class V2QuestionAxisSpec:
    """Especificación de uno de los 3 ejes temáticos oficiales de TutoIA V2."""

    index: int
    axis: str
    label: str
    default_source_section: str


V2_AXIS_SPECS: tuple[V2QuestionAxisSpec, ...] = (
    V2QuestionAxisSpec(
        index=0,
        axis="PROBLEMA_Y_FUNDAMENTACION",
        label="Problema y fundamentación",
        default_source_section="Planteamiento del problema y marco referencial · F-DC-125",
    ),
    V2QuestionAxisSpec(
        index=1,
        axis="METODOLOGIA_Y_DESARROLLO",
        label="Metodología y desarrollo",
        default_source_section="Objetivos, metodología y desarrollo · F-DC-125",
    ),
    V2QuestionAxisSpec(
        index=2,
        axis="RESULTADOS_Y_VALIDACION",
        label="Resultados y validación",
        default_source_section="Resultados, pruebas y validación · F-DC-125",
    ),
)


class AuraV2DefensePolicy:
    """Encapsula el arco conversacional de 3 preguntas principales de AURA V2 (F-DC-125)."""

    def default_source_section(self, index: int) -> str:
        """Retorna la sección documental F-DC-125 correspondiente al índice 0..2."""
        if 0 <= index < len(V2_AXIS_SPECS):
            return V2_AXIS_SPECS[index].default_source_section
        return "Informe Final F-DC-125"

    def default_axis(self, index: int) -> str:
        """Retorna el eje temático oficial V2 correspondiente al índice 0..2."""
        if 0 <= index < len(V2_AXIS_SPECS):
            return V2_AXIS_SPECS[index].axis
        return V2_THEMATIC_AXES[-1]

    def build_v2_jury_guidance(
        self,
        jury_strategy: JuryProfileStrategy,
        project: Project,
    ) -> str:
        """Directrices exclusivas V2 por perfil de jurado sin referencias a 4 preguntas de V1."""
        student_name = project.formatted_authors_greeting()
        address = f"el equipo ({student_name})" if project.is_team() else student_name
        oral_style = (
            "Estilo oral V2: redacta 1 o 2 oraciones claras y naturales (máximo 40 palabras), "
            "formula una sola pregunta concreta por eje, sin listas, viñetas ni Markdown."
        )
        if jury_strategy.profile == JuryProfile.TECNICO_RIGUROSO:
            return (
                f"Actúa como profesora y jurado técnica rigurosa pero respetuosa de las UTS conversando con {address} "
                "sobre su informe final F-DC-125. Formula 3 preguntas principales profundas sobre riesgos técnicos, "
                "supuestos de diseño y focos críticos detectados en vacios_detectados. "
                f"{oral_style}"
            )
        return (
            f"Actúa como profesora y jurado académica de las UTS dialogando con {address} sobre su informe final F-DC-125: "
            "tono cercano, respetuoso, fluido y formativo (no adversarial). "
            "Formula 3 preguntas principales abiertas, claras y directas sobre el contenido real del documento. "
            f"{oral_style}"
        )

    def build_v2_question_arc(self, project: Project) -> str:
        """Construye la instrucción de arco conversacional de 3 preguntas para F-DC-125."""
        student_name = project.formatted_authors_greeting()
        is_team = project.is_team()
        team_note = (
            f" Sustentación en equipo con {student_name}: usa plural natural ('ustedes', 'cuéntenme') "
            "e involúcralos equilibradamente."
            if is_team
            else f" Sustentación individual con {student_name}: tutea con respeto académico."
        )
        return (
            "SUSTENTACIÓN CONVERSACIONAL TUTOIA V2 — INFORME FINAL F-DC-125 (ENFOQUE RETROSPECTIVO/PASADO): "
            "El proyecto ya fue ejecutado y documentado en el F-DC-125. "
            "Diseña EXACTAMENTE 3 preguntas principales (índices 0, 1 y 2), cada una breve (1 o 2 oraciones claras), "
            "directa, conversacional y anclada a hallazgos reales del documento, SIN repetir la bienvenida inicial: "
            f"0=PROBLEMA_Y_FUNDAMENTACION (menciona brevemente '{project.title}' y pregunta qué problemática real abordaron y qué referentes teóricos o tecnológicos sustentaron su solución); "
            "1=METODOLOGIA_Y_DESARROLLO (indaga cómo aplicaron la metodología, arquitectura, herramientas o fases para cumplir los objetivos del proyecto); "
            "2=RESULTADOS_Y_VALIDACION (indaga qué resultados concretos obtuvieron en pruebas o validación y cómo respaldan las conclusiones del informe). "
            "Para cada pregunta incluye evaluation_focus interno (criterio esperado sin exponerlo en la pregunta), "
            "source_section legible del F-DC-125 y hasta 50 términos técnicos del proyecto para custom_vocabulary."
            f"{team_note}"
        )


_V2_VERDICT_LABELS: dict[Verdict, str] = {
    Verdict.APROBADO: "APROBADO",
    Verdict.APLAZADO: "APLAZADO",
    Verdict.NO_APROBADO: "NO APROBADO",
}

_V2_CLOSING_TEMPLATES: dict[Verdict, tuple[str, str]] = {
    Verdict.APROBADO: (
        "Excelente cierre, {name}. Has concluido tu sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Revisa en pantalla el desglose por criterios, tus fortalezas y oportunidades de mejora, y valida estos resultados con el jurado docente UTS para el registro definitivo.",
        "Excelente cierre, {name}. Han concluido su sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Revisen en pantalla el desglose por criterios, sus fortalezas y oportunidades de mejora, y validen estos resultados con el jurado docente UTS para el registro definitivo.",
    ),
    Verdict.APLAZADO: (
        "Buen esfuerzo, {name}. Has concluido tu sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Revisa en pantalla el desglose por criterios y tus oportunidades de mejora para fortalecer tu proyecto con tu director, y valida estas observaciones con el jurado docente UTS.",
        "Buen esfuerzo, {name}. Han concluido su sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Revisen en pantalla el desglose por criterios y sus oportunidades de mejora para fortalecer su proyecto con su director, y validen estas observaciones con el jurado docente UTS.",
    ),
    Verdict.NO_APROBADO: (
        "Gracias por tu participación, {name}. Has concluido tu sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Revisa en pantalla cada criterio y las oportunidades de mejora junto con tu director de proyecto, y solicita retroalimentación al jurado docente UTS antes de una nueva práctica.",
        "Gracias por su participación, {name}. Han concluido su sustentación ante AURA con una calificación preliminar de {score:.2f} sobre 5.00, correspondiente al concepto {verdict_label}. Revisen en pantalla cada criterio y las oportunidades de mejora junto con su director de proyecto, y soliciten retroalimentación al jurado docente UTS antes de una nueva práctica.",
    ),
}


def build_v2_defense_closing_message(
    verdict: Verdict,
    overall_score: float,
    student_name: str = "estudiante",
    is_team: bool = False,
) -> str:
    """Genera el mensaje de cierre exclusivo de V2 sin anunciar descargas de actas no disponibles."""
    singular, plural = _V2_CLOSING_TEMPLATES[verdict]
    template = plural if is_team else singular
    return template.format(
        name=student_name.strip() or "estudiante",
        score=overall_score,
        verdict_label=_V2_VERDICT_LABELS[verdict],
    )
