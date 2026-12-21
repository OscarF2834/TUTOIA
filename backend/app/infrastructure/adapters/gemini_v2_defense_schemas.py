"""Esquemas Pydantic v2 exclusivos para Structured Outputs de planificación V2 (3 preguntas)."""
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from app.domain.strategies.aura_v2_defense_policy import V2_THEMATIC_AXES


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
    """Plan estructurado V2 de exactamente 3 preguntas principales con ejes e índices en orden."""

    questions: list[V2PlannedQuestionSchema] = Field(min_length=3, max_length=3)
    custom_vocabulary: list[str] = Field(
        max_length=50,
        description="Hasta 50 términos técnicos, siglas, autores o conceptos clave del F-DC-125.",
    )

    @model_validator(mode="after")
    def _validate_indices_and_unique_axes_in_order(self) -> "V2DefenseSessionPlanSchema":
        indices = [q.index for q in self.questions]
        if indices != [0, 1, 2]:
            raise ValueError(
                f"Las preguntas V2 deben venir con índices exactos [0, 1, 2] en orden; recibido: {indices}"
            )
        axes = tuple(q.thematic_axis for q in self.questions)
        if axes != V2_THEMATIC_AXES:
            raise ValueError(
                f"Los ejes temáticos V2 deben ser únicos y en orden exacto {V2_THEMATIC_AXES}; recibido: {axes}"
            )
        return self
