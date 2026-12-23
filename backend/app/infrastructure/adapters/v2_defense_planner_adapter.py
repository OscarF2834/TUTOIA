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
    resolve_v2_angle_indices,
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


def _clean_items(items: list[str] | None, limit: int = 2, max_item_len: int = 40) -> list[str]:
    if not items:
        return []
    result: list[str] = []
    for raw in items:
        clean = " ".join((raw or "").split()).strip(" .;,")
        if clean:
            result.append(_short_snippet(clean, max_item_len))
        if len(result) >= limit:
            break
    return result


def _join_list(items: list[str]) -> str:
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    return f"{items[0]} y {items[1]}"


def _find_gap_snippet(payload: DefensePreparationInput, axis_keywords: tuple[str, ...]) -> str | None:
    gaps = payload.analysis.detected_gaps or []
    for gap in gaps:
        axis_upper = (gap.thematic_axis or "").upper()
        if any(kw in axis_upper for kw in axis_keywords) and (gap.gap_description or "").strip():
            return _short_snippet(gap.gap_description, 65)
    return None


class HeuristicV2DefensePlannerAdapter:
    """Respaldo determinista local contextualizado para las 3 preguntas principales de TutoIA V2."""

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
        title_short = _short_snippet(payload.project.title, 70)
        angle_0, angle_1, angle_2 = resolve_v2_angle_indices(payload.session_seed)

        q0 = self._build_q0(payload, student, is_team, title_short, angle_0)
        q1 = self._build_q1(payload, is_team, angle_1)
        q2 = self._build_q2(payload, is_team, angle_2)

        problem_focus = _short_snippet(syn.central_problem, 60) if (syn.central_problem or "").strip() else title_short
        method_focus = (
            _short_snippet(syn.research_type_and_approach, 55)
            if (syn.research_type_and_approach or "").strip()
            else "enfoque documentado en el F-DC-125"
        )
        validation_focus = (
            _short_snippet(syn.validation_scope, 55)
            if (syn.validation_scope or "").strip()
            else "evidencia y conclusiones del F-DC-125"
        )

        questions = [
            PlannedQuestion(
                index=0,
                thematic_axis=self._policy.default_axis(0),
                question_text=q0,
                evaluation_focus=f"Dominio del problema y sustento conceptual ({problem_focus}).",
                source_section=self._policy.default_source_section(0),
            ),
            PlannedQuestion(
                index=1,
                thematic_axis=self._policy.default_axis(1),
                question_text=q1,
                evaluation_focus=f"Aplicación metodológica y desarrollo ({method_focus}).",
                source_section=self._policy.default_source_section(1),
            ),
            PlannedQuestion(
                index=2,
                thematic_axis=self._policy.default_axis(2),
                question_text=q2,
                evaluation_focus=f"Evidencia de resultados y validación ({validation_focus}).",
                source_section=self._policy.default_source_section(2),
            ),
        ]
        vocab = HeuristicDefenseDialogAdapter._build_vocabulary(payload)
        latency_ms = int((time.perf_counter() - started) * 1000)
        logger.info(
            "Planificación V2 generada | model=%s | fallback=true | angles=%s | latency_ms=%d",
            HEURISTIC_V2_PLANNER_MODEL,
            (angle_0, angle_1, angle_2),
            latency_ms,
        )
        return DefensePreparationResult(
            questions=questions,
            custom_vocabulary=vocab,
            model_used=HEURISTIC_V2_PLANNER_MODEL,
            latency_ms=latency_ms,
        )

    @staticmethod
    def _build_q0(
        payload: DefensePreparationInput,
        student: str,
        is_team: bool,
        title_short: str,
        variant: int,
    ) -> str:
        syn = payload.analysis.academic_synthesis
        problem = _short_snippet(syn.central_problem, 65) if (syn.central_problem or "").strip() else ""
        techs = _join_list(_clean_items(syn.technologies_and_instruments, limit=2, max_item_len=32))
        objective = _short_snippet(syn.general_objective, 65) if (syn.general_objective or "").strip() else ""

        if variant == 0:
            if problem:
                return (
                    f"{student}, en su proyecto {title_short}, ¿cómo delimitaron la problemática de {problem} y qué referentes sustentaron su solución?"
                    if is_team
                    else f"{student}, en tu proyecto {title_short}, ¿cómo delimitaste la problemática de {problem} y qué referentes sustentaron tu solución?"
                )
            return (
                f"{student}, sobre su proyecto {title_short}, ¿qué problemática real abordaron y qué referentes fundamentaron su solución?"
                if is_team
                else f"{student}, sobre tu proyecto {title_short}, ¿qué problemática real abordaste y qué referentes fundamentaron tu solución?"
            )
        if variant == 1:
            if techs:
                return (
                    f"{student}, respecto a {title_short}, ¿por qué eligieron apoyarse en {techs} frente a otras alternativas para atender la necesidad planteada?"
                    if is_team
                    else f"{student}, respecto a {title_short}, ¿por qué elegiste apoyarte en {techs} frente a otras alternativas para atender la necesidad planteada?"
                )
            if objective:
                return (
                    f"{student}, en {title_short}, ¿qué criterios teóricos o técnicos respaldaron su objetivo de {objective}?"
                    if is_team
                    else f"{student}, en {title_short}, ¿qué criterios teóricos o técnicos respaldaron tu objetivo de {objective}?"
                )
            return (
                f"{student}, en {title_short}, ¿qué criterios orientaron la selección de los referentes que respaldan el informe?"
                if is_team
                else f"{student}, en {title_short}, ¿qué criterios orientaron la selección de los referentes que respaldan tu informe?"
            )
        if problem and objective:
            return (
                f"{student}, al plantear {title_short}, ¿cómo conectaron la situación de {problem} con el alcance definido en el objetivo general?"
                if is_team
                else f"{student}, al plantear {title_short}, ¿cómo conectaste la situación de {problem} con el alcance definido en tu objetivo general?"
            )
        return (
            f"{student}, en el contexto de {title_short}, ¿qué evidencia inicial del entorno justificó intervenir con esta propuesta?"
            if is_team
            else f"{student}, en el contexto de {title_short}, ¿qué evidencia inicial del entorno justificó intervenir con tu propuesta?"
        )

    @staticmethod
    def _build_q1(payload: DefensePreparationInput, is_team: bool, variant: int) -> str:
        syn = payload.analysis.academic_synthesis
        techs = _join_list(_clean_items(syn.technologies_and_instruments, limit=2, max_item_len=32))
        phases = _join_list(_clean_items(syn.phases_or_stages, limit=2, max_item_len=32))
        approach = (
            _short_snippet(syn.research_type_and_approach, 55)
            if (syn.research_type_and_approach or "").strip()
            else ""
        )
        method_gap = _find_gap_snippet(payload, ("METODOLOG", "DESARROLLO", "ARQUITECT", "TECNIC"))

        if variant == 0:
            if techs:
                return (
                    f"¿Qué decisiones técnicas guiaron el uso de {techs} dentro del desarrollo y qué compromisos implicaron?"
                    if is_team
                    else f"¿Qué decisiones técnicas guiaron tu uso de {techs} dentro del desarrollo y qué compromisos implicaron?"
                )
            if approach:
                return (
                    f"¿Cómo tradujeron el enfoque de {approach} en decisiones concretas durante el desarrollo del proyecto?"
                    if is_team
                    else f"¿Cómo tradujiste el enfoque de {approach} en decisiones concretas durante el desarrollo del proyecto?"
                )
            return (
                "¿Qué decisiones técnicas o de diseño fueron determinantes para ejecutar la metodología documentada en el informe?"
                if is_team
                else "¿Qué decisiones técnicas o de diseño fueron determinantes para ejecutar la metodología documentada en tu informe?"
            )
        if variant == 1:
            if phases:
                return (
                    f"¿Cómo articularon las fases de {phases} para evidenciar el cumplimiento de los objetivos específicos?"
                    if is_team
                    else f"¿Cómo articulaste las fases de {phases} para evidenciar el cumplimiento de los objetivos específicos?"
                )
            return (
                "¿Cómo comprobaron que cada fase ejecutada aportó directamente al cumplimiento de los objetivos específicos?"
                if is_team
                else "¿Cómo comprobaste que cada fase ejecutada aportó directamente al cumplimiento de los objetivos específicos?"
            )
        if method_gap:
            return (
                f"El análisis señala una observación en este eje: {method_gap}. ¿Cómo resolvieron o mitigaron ese aspecto durante la ejecución?"
                if is_team
                else f"El análisis señala una observación en este eje: {method_gap}. ¿Cómo resolviste o mitigaste ese aspecto durante la ejecución?"
            )
        if approach and techs:
            return (
                f"Durante la ejecución bajo {approach}, ¿qué dificultades surgieron al integrar {techs} y cómo las manejaron?"
                if is_team
                else f"Durante la ejecución bajo {approach}, ¿qué dificultades surgieron al integrar {techs} y cómo las manejaste?"
            )
        return (
            "¿Qué restricciones o ajustes surgieron al llevar la metodología planteada a la práctica y cómo los resolvieron?"
            if is_team
            else "¿Qué restricciones o ajustes surgieron al llevar la metodología planteada a la práctica y cómo los resolviste?"
        )

    @staticmethod
    def _build_q2(payload: DefensePreparationInput, is_team: bool, variant: int) -> str:
        syn = payload.analysis.academic_synthesis
        validation = (
            _short_snippet(syn.validation_scope, 65)
            if (syn.validation_scope or "").strip()
            else ""
        )
        results = (
            _short_snippet(syn.results_and_conclusions_summary, 65)
            if (syn.results_and_conclusions_summary or "").strip()
            else ""
        )
        result_gap = _find_gap_snippet(payload, ("RESULTAD", "VALIDAC", "PRUEBA", "CONCLUS"))

        if variant == 0:
            if validation:
                return (
                    f"A partir de la validación en {validation}, ¿qué hallazgos respaldan con mayor fuerza el aporte del proyecto y qué limitaciones identificaron?"
                    if is_team
                    else f"A partir de la validación en {validation}, ¿qué hallazgos respaldan con mayor fuerza el aporte del proyecto y qué limitaciones identificaste?"
                )
            return (
                "¿Qué evidencia principal obtuvieron al validar el proyecto y qué limitaciones reconocen en ese proceso?"
                if is_team
                else "¿Qué evidencia principal obtuviste al validar el proyecto y qué limitaciones reconoces en ese proceso?"
            )
        if variant == 1:
            if results:
                return (
                    f"Considerando el resultado documentado de {results}, ¿cómo demostraron en el informe que respalda sus conclusiones?"
                    if is_team
                    else f"Considerando el resultado documentado de {results}, ¿cómo demostraste en el informe que respalda tus conclusiones?"
                )
            return (
                "¿Cómo se corresponden las evidencias presentadas en el informe con cada una de las conclusiones que formularon?"
                if is_team
                else "¿Cómo se corresponden las evidencias presentadas en el informe con cada una de las conclusiones que formulaste?"
            )
        if result_gap:
            return (
                f"Respecto al foco detectado sobre {result_gap}, ¿qué evidencia adicional consideran clave para fortalecer la validación?"
                if is_team
                else f"Respecto al foco detectado sobre {result_gap}, ¿qué evidencia adicional consideras clave para fortalecer la validación?"
            )
        if validation and results:
            return (
                f"Al contrastar {validation} con {results}, ¿qué escenario quedó fuera de las pruebas y por qué?"
                if is_team
                else f"Al contrastar {validation} con {results}, ¿qué escenario quedó fuera de las pruebas y por qué?"
            )
        return (
            "¿Qué escenarios quedaron fuera del alcance de validación reportado y cómo afectan la interpretación de sus resultados?"
            if is_team
            else "¿Qué escenarios quedaron fuera del alcance de validación reportado y cómo afectan la interpretación de tus resultados?"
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
        system_instruction = (
            f"Eres AURA, profesora universitaria y jurado evaluadora de las UTS en diálogo oral directo con {student_name}. "
            f"{self._policy.build_v2_jury_guidance(payload.jury_strategy, payload.project)} "
            f"{self._policy.build_v2_question_arc(payload.project, session_seed=payload.session_seed)}"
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
        questions = [
            PlannedQuestion(
                index=q.index,
                thematic_axis=q.thematic_axis,
                question_text=q.question_text.strip(),
                evaluation_focus=q.evaluation_focus.strip(),
                source_section=q.source_section.strip() or self._policy.default_source_section(q.index),
            )
            for q in parsed.questions
        ]
        vocab = [term.strip() for term in parsed.custom_vocabulary if term.strip()][:50]
        latency_ms = int((time.perf_counter() - started) * 1000)
        logger.info(
            "Planificación V2 generada | model=%s | fallback=false | angles=%s | latency_ms=%d",
            used_model,
            resolve_v2_angle_indices(payload.session_seed),
            latency_ms,
        )
        return DefensePreparationResult(
            questions=questions,
            custom_vocabulary=vocab,
            model_used=used_model,
            latency_ms=latency_ms,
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
