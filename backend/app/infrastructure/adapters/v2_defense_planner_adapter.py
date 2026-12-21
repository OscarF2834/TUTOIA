"""Adaptadores de planificación exclusiva V2 (3 preguntas F-DC-125): Gemini + respaldo heurístico."""
from collections.abc import Callable
import logging
import time
from typing import Any

from pydantic import ValidationError

from app.domain.entities.defense_session import PlannedQuestion
from app.domain.exceptions.fdc_exceptions import (
    AiProviderUnavailableError,
    AiResponseValidationError,
    FdcDomainError,
)
from app.domain.ports.aura_v2_ports import V2SessionPlannerPort
from app.domain.ports.defense_ai_ports import (
    DefensePreparationInput,
    DefensePreparationResult,
)
from app.domain.strategies.aura_v2_defense_policy import (
    V2_MAIN_QUESTION_COUNT,
    AuraV2DefensePolicy,
)
from app.infrastructure.adapters.gemini_client_helper import (
    build_gemini_client,
    execute_with_failover,
    extract_status_code,
)
from app.infrastructure.adapters.gemini_defense_dialog_adapter import (
    GeminiDefenseDialogAdapter,
)
from app.infrastructure.adapters.gemini_v2_defense_schemas import (
    V2DefenseSessionPlanSchema,
)
from app.infrastructure.adapters.heuristic_defense_dialog_adapter import (
    HeuristicDefenseDialogAdapter,
    _short_snippet,
)

logger = logging.getLogger("tutoia.ai.v2.planner")
HEURISTIC_V2_PLANNER_MODEL = "heuristic-v2-local"


class HeuristicV2DefensePlannerAdapter:
    """Respaldo determinista local compatible con las 3 preguntas principales de TutoIA V2."""

    def __init__(self, policy: AuraV2DefensePolicy | None = None) -> None:
        self._policy = policy or AuraV2DefensePolicy()

    def generate_v2_session_plan(
        self,
        payload: DefensePreparationInput,
    ) -> DefensePreparationResult:
        started = time.perf_counter()
        student = payload.project.formatted_authors_greeting()
        is_team = payload.project.is_team()
        syn = payload.analysis.academic_synthesis
        title_short = _short_snippet(payload.project.title, 75)

        q0 = (
            f"{student}, sobre su proyecto {title_short}, "
            "¿qué problemática real abordaron y qué referentes teóricos o tecnológicos fundamentaron su solución?"
            if is_team
            else f"{student}, sobre tu proyecto {title_short}, "
            "¿qué problemática real abordaste y qué referentes teóricos o tecnológicos fundamentaron tu solución?"
        )
        q1 = (
            "¿Cómo aplicaron la metodología, la arquitectura y las herramientas seleccionadas para cumplir los objetivos del proyecto?"
            if is_team
            else "¿Cómo aplicaste la metodología, la arquitectura y las herramientas seleccionadas para cumplir los objetivos del proyecto?"
        )
        q2 = (
            "¿Qué resultados concretos obtuvieron en las pruebas o validación y cómo respaldan las conclusiones de su informe?"
            if is_team
            else "¿Qué resultados concretos obtuviste en las pruebas o validación y cómo respaldan las conclusiones de tu informe?"
        )

        questions = [
            PlannedQuestion(
                index=0,
                thematic_axis=self._policy.default_axis(0),
                question_text=q0,
                evaluation_focus=f"Dominio del problema y sustento conceptual ({_short_snippet(syn.central_problem, 60)}).",
                source_section=self._policy.default_source_section(0),
            ),
            PlannedQuestion(
                index=1,
                thematic_axis=self._policy.default_axis(1),
                question_text=q1,
                evaluation_focus=f"Aplicación metodológica y desarrollo ({_short_snippet(syn.research_type_and_approach, 55)}).",
                source_section=self._policy.default_source_section(1),
            ),
            PlannedQuestion(
                index=2,
                thematic_axis=self._policy.default_axis(2),
                question_text=q2,
                evaluation_focus=f"Evidencia de resultados y validación ({_short_snippet(syn.validation_scope, 55)}).",
                source_section=self._policy.default_source_section(2),
            ),
        ]
        vocab = HeuristicDefenseDialogAdapter._build_vocabulary(payload)
        return DefensePreparationResult(
            questions=questions,
            custom_vocabulary=vocab,
            model_used=HEURISTIC_V2_PLANNER_MODEL,
            latency_ms=int((time.perf_counter() - started) * 1000),
        )


class GeminiV2DefensePlannerAdapter:
    """Planificador Gemini V2 de una sola llamada con Structured Outputs para 3 preguntas."""

    def __init__(
        self,
        api_key: str,
        model: str,
        fallback_models: list[str],
        timeout_seconds: int = 45,
        max_retries: int = 1,
        base_delay_seconds: float = 1.5,
        client_factory: Callable[[], Any] | None = None,
        policy: AuraV2DefensePolicy | None = None,
    ) -> None:
        self._api_key = api_key
        clean_primary = model.strip()
        self._models = [
            clean_primary,
            *[m.strip() for m in fallback_models if m.strip() and m.strip() != clean_primary],
        ]
        self._timeout_seconds = timeout_seconds
        self._max_retries = max_retries
        self._base_delay = base_delay_seconds
        self._client_factory = client_factory
        self._policy = policy or AuraV2DefensePolicy()

    def _client(self) -> Any:
        if self._client_factory is not None:
            return self._client_factory()
        return build_gemini_client(self._api_key, self._timeout_seconds, self._models[0])

    def generate_v2_session_plan(
        self,
        payload: DefensePreparationInput,
    ) -> DefensePreparationResult:
        started = time.perf_counter()
        student_name = payload.project.formatted_authors_greeting()
        is_team = payload.project.is_team()
        system_instruction = (
            f"Eres AURA, profesora universitaria y jurado evaluadora de las UTS en diálogo oral directo con {student_name}. "
            f"{payload.jury_strategy.build_question_generation_guidance(payload.fdc_type, student_name, is_team)} "
            f"{self._policy.build_v2_question_arc(payload.project)}"
        )
        prompt = GeminiDefenseDialogAdapter._build_plan_prompt(payload, student_name)
        schema = V2DefenseSessionPlanSchema.model_json_schema()

        raw_text, used_model = execute_with_failover(
            self._models,
            self._max_retries,
            self._base_delay,
            lambda model: self._invoke_structured(model, system_instruction, prompt, schema),
        )
        parsed = self._validate_json(raw_text, used_model)
        ordered = sorted(parsed.questions, key=lambda item: item.index)
        questions = [
            PlannedQuestion(
                index=idx,
                thematic_axis=q.thematic_axis,
                question_text=q.question_text.strip(),
                evaluation_focus=q.evaluation_focus.strip(),
                source_section=q.source_section.strip() or self._policy.default_source_section(idx),
            )
            for idx, q in enumerate(ordered[:V2_MAIN_QUESTION_COUNT])
        ]
        vocab = [term.strip() for term in parsed.custom_vocabulary if term.strip()][:50]
        return DefensePreparationResult(
            questions=questions,
            custom_vocabulary=vocab,
            model_used=used_model,
            latency_ms=int((time.perf_counter() - started) * 1000),
        )

    def _invoke_structured(self, model: str, system_instruction: str, prompt: str, schema: dict) -> str:
        client = self._client()
        try:
            if "2.5" in model and hasattr(client, "models"):
                return GeminiDefenseDialogAdapter._invoke_generate_content(
                    client, model, system_instruction, prompt, schema
                )
            try:
                interaction = client.interactions.create(
                    model=model,
                    system_instruction=system_instruction,
                    input=prompt,
                    response_format={"type": "text", "mime_type": "application/json", "schema": schema},
                    timeout=float(self._timeout_seconds),
                )
                return interaction.output_text or ""
            except Exception as exc:
                status = extract_status_code(exc)
                if (isinstance(exc, AttributeError) or status in (400, 404)) and hasattr(client, "models"):
                    return GeminiDefenseDialogAdapter._invoke_generate_content(
                        client, model, system_instruction, prompt, schema
                    )
                raise
        except FdcDomainError:
            raise
        except Exception as exc:
            raise AiProviderUnavailableError(
                message="Error comunicándose con Google Gemini al planificar la sustentación V2.",
                context={"reason": str(exc), "model": model, "status_code": extract_status_code(exc)},
            ) from exc

    @staticmethod
    def _validate_json(raw_text: str, model: str) -> V2DefenseSessionPlanSchema:
        try:
            return V2DefenseSessionPlanSchema.model_validate_json(raw_text)
        except ValidationError as exc:
            raise AiResponseValidationError(
                message="La respuesta estructurada de Gemini para el plan V2 fue inválida.",
                context={"errors": exc.errors(), "model": model},
            ) from exc


class FallbackV2SessionPlannerAdapter:
    """Intenta planificación V2 con Gemini y cae al respaldo heurístico de 3 preguntas."""

    def __init__(
        self,
        primary: V2SessionPlannerPort,
        secondary: V2SessionPlannerPort,
    ) -> None:
        self._primary = primary
        self._secondary = secondary

    def generate_v2_session_plan(
        self,
        payload: DefensePreparationInput,
    ) -> DefensePreparationResult:
        try:
            return self._primary.generate_v2_session_plan(payload)
        except Exception as exc:
            logger.warning(
                "Planificador IA V2 primario falló | detail=%s | usando respaldo heurístico V2",
                exc,
            )
            return self._secondary.generate_v2_session_plan(payload)
