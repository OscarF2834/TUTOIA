"""Esquemas Pydantic v2 exclusivos para Structured Outputs de planificación V2 (3 preguntas)."""
from typing import Literal

from pydantic import BaseModel, Field


class V2PlannedQuestionSchema(BaseModel):
    """Pregunta principal estructurada para la sustentación oral TutoIA V2."""

    index: int = Field(ge=0, le=2)
    thematic_axis: Literal[
        "PROBLEMA_Y_FUNDAMENTACION",
        "METODOLOGIA_Y_DESARROLLO",
        "RESULTADOS_Y_VALIDACION",
    ]
    question_text: str = Field(min_length=15)
    evaluation_focus: str = Field(min_length=10)
    source_section: str = Field(
        min_length=3,
        description="Sección del informe F-DC-125 que fundamenta la pregunta.",
    )


class V2DefenseSessionPlanSchema(BaseModel):
    """Plan estructurado V2 de exactamente 3 preguntas principales y vocabulario técnico."""

    questions: list[V2PlannedQuestionSchema] = Field(min_length=3, max_length=3)
    custom_vocabulary: list[str] = Field(
        max_length=50,
        description="Hasta 50 términos técnicos, siglas, autores o conceptos clave del F-DC-125.",
    )
