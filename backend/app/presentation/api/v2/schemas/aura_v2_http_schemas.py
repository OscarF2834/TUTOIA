"""Esquemas Pydantic v2 de entrada para endpoints conversacionales de TutoIA V2."""
from pydantic import BaseModel, ConfigDict, Field, field_validator

_MAX_PARAM_ENTRIES = 4
_MAX_PARAM_KEY_LEN = 40
_MAX_PARAM_VALUE_LEN = 220


class V2SpeechSynthesizeRequestSchema(BaseModel):
    """Solicitud HTTP restringida a guiones autorizados por identificador."""

    model_config = ConfigDict(extra="forbid")

    script_id: str = Field(
        ...,
        min_length=2,
        max_length=64,
        description="Identificador del guion autorizado en el catálogo cerrado de AURA V2.",
        examples=["WELCOME_INTRO"],
    )
    params: dict[str, str] = Field(
        default_factory=dict,
        description="Parámetros dinámicos estrictamente validados para el guion.",
    )

    @field_validator("params")
    @classmethod
    def _validate_params_bounds(cls, value: dict[str, str]) -> dict[str, str]:
        if len(value) > _MAX_PARAM_ENTRIES:
            raise ValueError(f"Se admiten máximo {_MAX_PARAM_ENTRIES} parámetros por solicitud.")
        for key, item in value.items():
            if not key or len(key) > _MAX_PARAM_KEY_LEN:
                raise ValueError("Clave de parámetro inválida o excesivamente larga.")
            if len(item) > _MAX_PARAM_VALUE_LEN:
                raise ValueError(
                    f"El parámetro '{key}' excede el límite de {_MAX_PARAM_VALUE_LEN} caracteres."
                )
        return value
