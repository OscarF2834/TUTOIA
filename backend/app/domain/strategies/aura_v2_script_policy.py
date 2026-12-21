"""Catálogo cerrado y estrategias de renderizado de guiones autorizados para AURA V2."""
from abc import ABC, abstractmethod
from collections.abc import Mapping
from enum import StrEnum
import re

from app.domain.exceptions.aura_v2_exceptions import (
    InvalidV2ScriptParamsError,
    UnsupportedV2ScriptError,
)

MAX_RENDERED_SCRIPT_CHARS = 360
_TITLE_MIN_LEN = 4
_TITLE_MAX_LEN = 180
_NAMES_MIN_LEN = 2
_NAMES_MAX_LEN = 120

_FORBIDDEN_TOKEN_RE = re.compile(r"(?i)(https?://|www\.|[<>{}`\\]|[\x00-\x1f\x7f])")
_VALID_TITLE_RE = re.compile(r"^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9][A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9 ,.:;()/'\"-]*$")
_VALID_NAMES_RE = re.compile(r"^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ ,.'-]*$")


class V2ScriptId(StrEnum):
    """Identificadores cerrados de locuciones autorizadas en TutoIA V2."""

    WELCOME_INTRO = "WELCOME_INTRO"
    REQUEST_FDC_125 = "REQUEST_FDC_125"
    ANALYSIS_STARTED = "ANALYSIS_STARTED"
    ANALYSIS_REVIEWING_OBJECTIVES = "ANALYSIS_REVIEWING_OBJECTIVES"
    ANALYSIS_REVIEWING_METHODOLOGY = "ANALYSIS_REVIEWING_METHODOLOGY"
    ANALYSIS_COMPLETED_WITH_METADATA = "ANALYSIS_COMPLETED_WITH_METADATA"
    ANALYSIS_COMPLETED_GENERIC = "ANALYSIS_COMPLETED_GENERIC"
    ASK_READY_CONFIRMATION = "ASK_READY_CONFIRMATION"
    DEFENSE_STARTING = "DEFENSE_STARTING"
    INTERRUPT_ACKNOWLEDGED = "INTERRUPT_ACKNOWLEDGED"


def _collapse_spaces(raw: str) -> str:
    return re.sub(r"\s+", " ", raw).strip()


def _reject_unexpected_keys(
    script_id: V2ScriptId,
    params: Mapping[str, str],
    allowed: frozenset[str],
) -> None:
    unexpected = sorted(set(params.keys()) - allowed)
    if unexpected:
        raise InvalidV2ScriptParamsError(
            message="Se recibieron parámetros no permitidos para el guion solicitado.",
            context={"script_id": script_id.value, "unexpected_params": unexpected},
        )


def _validate_project_title(raw_title: str | None, script_id: V2ScriptId) -> str:
    cleaned = _collapse_spaces(raw_title or "").strip(" .")
    if len(cleaned) < _TITLE_MIN_LEN or len(cleaned) > _TITLE_MAX_LEN:
        raise InvalidV2ScriptParamsError(
            message=f"El parámetro 'project_title' debe tener entre {_TITLE_MIN_LEN} y {_TITLE_MAX_LEN} caracteres.",
            context={
                "script_id": script_id.value,
                "param": "project_title",
                "length": len(cleaned),
            },
        )
    if _FORBIDDEN_TOKEN_RE.search(cleaned) or not _VALID_TITLE_RE.match(cleaned):
        raise InvalidV2ScriptParamsError(
            message="El parámetro 'project_title' contiene caracteres o enlaces no permitidos.",
            context={"script_id": script_id.value, "param": "project_title"},
        )
    return cleaned


def _validate_optional_student_names(raw_names: str | None, script_id: V2ScriptId) -> str | None:
    if raw_names is None:
        return None
    cleaned = _collapse_spaces(raw_names).strip(" .,")
    if not cleaned:
        return None
    if len(cleaned) < _NAMES_MIN_LEN or len(cleaned) > _NAMES_MAX_LEN:
        raise InvalidV2ScriptParamsError(
            message=f"El parámetro 'student_names' debe tener entre {_NAMES_MIN_LEN} y {_NAMES_MAX_LEN} caracteres.",
            context={
                "script_id": script_id.value,
                "param": "student_names",
                "length": len(cleaned),
            },
        )
    if _FORBIDDEN_TOKEN_RE.search(cleaned) or not _VALID_NAMES_RE.match(cleaned):
        raise InvalidV2ScriptParamsError(
            message="El parámetro 'student_names' solo admite nombres válidos sin números ni símbolos.",
            context={"script_id": script_id.value, "param": "student_names"},
        )
    return cleaned


def _is_plural_names(student_names: str) -> bool:
    lowered = f" {student_names.lower()} "
    return "," in student_names or " y " in lowered or " e " in lowered


class V2ScriptStrategy(ABC):
    """Estrategia de validación y composición de un guion autorizado de V2."""

    @abstractmethod
    def render(self, script_id: V2ScriptId, params: Mapping[str, str]) -> str:
        """Valida parámetros permitidos y retorna el enunciado final de AURA."""


class StaticV2ScriptStrategy(V2ScriptStrategy):
    """Estrategia para guiones institucionales fijos sin parámetros dinámicos."""

    def __init__(self, template: str) -> None:
        self._template = template

    def render(self, script_id: V2ScriptId, params: Mapping[str, str]) -> str:
        _reject_unexpected_keys(script_id, params, frozenset())
        return self._template


class MetadataCompletedV2ScriptStrategy(V2ScriptStrategy):
    """Estrategia para anunciar finalización real del análisis F-DC-125 con título y autores."""

    _ALLOWED = frozenset({"project_title", "student_names"})

    def render(self, script_id: V2ScriptId, params: Mapping[str, str]) -> str:
        _reject_unexpected_keys(script_id, params, self._ALLOWED)
        title = _validate_project_title(params.get("project_title"), script_id)
        names = _validate_optional_student_names(params.get("student_names"), script_id)
        if names:
            return f"He finalizado la revisión del proyecto titulado {title}, presentado por {names}."
        return f"He finalizado la revisión del proyecto titulado {title}."


class ReadyConfirmationV2ScriptStrategy(V2ScriptStrategy):
    """Estrategia para solicitar confirmación previa al inicio de las 3 preguntas V2."""

    _ALLOWED = frozenset({"student_names"})

    def render(self, script_id: V2ScriptId, params: Mapping[str, str]) -> str:
        _reject_unexpected_keys(script_id, params, self._ALLOWED)
        names = _validate_optional_student_names(params.get("student_names"), script_id)
        if not names:
            return (
                "Vamos a realizar una sustentación oral con tres preguntas principales "
                "sobre el informe F-DC-125. ¿Podemos iniciar la sustentación?"
            )
        if _is_plural_names(names):
            return (
                f"{names}, vamos a realizar una sustentación oral con tres preguntas principales "
                "sobre su informe F-DC-125. ¿Están preparados para iniciar?"
            )
        return (
            f"{names}, vamos a realizar una sustentación oral con tres preguntas principales "
            "sobre tu informe F-DC-125. ¿Estás preparado para iniciar?"
        )


_SCRIPT_STRATEGIES: dict[V2ScriptId, V2ScriptStrategy] = {
    V2ScriptId.WELCOME_INTRO: StaticV2ScriptStrategy(
        "Hola, te doy la bienvenida a TutoIA de las Unidades Tecnológicas de Santander. "
        "Soy AURA, tu evaluadora académica para la sustentación de tu trabajo de grado. "
        "Cuando estés listo, presiona Continuar para comenzar."
    ),
    V2ScriptId.REQUEST_FDC_125: StaticV2ScriptStrategy(
        "Para continuar, por favor carga tu informe final en el formato institucional F-DC-125. "
        "Verificaré su estructura académica antes de preparar nuestra conversación."
    ),
    V2ScriptId.ANALYSIS_STARTED: StaticV2ScriptStrategy(
        "Dame un momento mientras analizo tu proyecto y verifico la estructura del formato F-DC-125."
    ),
    V2ScriptId.ANALYSIS_REVIEWING_OBJECTIVES: StaticV2ScriptStrategy(
        "Estoy revisando el planteamiento del problema y los objetivos formulados en tu documento."
    ),
    V2ScriptId.ANALYSIS_REVIEWING_METHODOLOGY: StaticV2ScriptStrategy(
        "Veo aspectos interesantes en el desarrollo metodológico; estoy contrastando su coherencia."
    ),
    V2ScriptId.ANALYSIS_COMPLETED_WITH_METADATA: MetadataCompletedV2ScriptStrategy(),
    V2ScriptId.ANALYSIS_COMPLETED_GENERIC: StaticV2ScriptStrategy(
        "He completado la revisión estructural de tu documento F-DC-125."
    ),
    V2ScriptId.ASK_READY_CONFIRMATION: ReadyConfirmationV2ScriptStrategy(),
    V2ScriptId.DEFENSE_STARTING: StaticV2ScriptStrategy(
        "Perfecto. Demos inicio formal a la sustentación académica. Escucha con atención la primera pregunta."
    ),
    V2ScriptId.INTERRUPT_ACKNOWLEDGED: StaticV2ScriptStrategy(
        "Adelante, te escucho."
    ),
}


def render_authorized_v2_script(
    script_id_raw: str,
    params: Mapping[str, str] | None = None,
) -> tuple[V2ScriptId, str]:
    """Resuelve un guion autorizado del catálogo V2 y valida longitud final."""
    normalized_key = (script_id_raw or "").strip().upper()
    try:
        script_id = V2ScriptId(normalized_key)
    except ValueError as exc:
        raise UnsupportedV2ScriptError(
            message="El identificador de guion solicitado no está autorizado en TutoIA V2.",
            context={"allowed_scripts": [item.value for item in V2ScriptId]},
        ) from exc

    safe_params = params if params is not None else {}
    rendered = _SCRIPT_STRATEGIES[script_id].render(script_id, safe_params)
    if len(rendered) > MAX_RENDERED_SCRIPT_CHARS:
        raise InvalidV2ScriptParamsError(
            message="El guion resultante excede la longitud máxima permitida para síntesis.",
            context={"script_id": script_id.value, "max_chars": MAX_RENDERED_SCRIPT_CHARS},
        )
    return script_id, rendered
