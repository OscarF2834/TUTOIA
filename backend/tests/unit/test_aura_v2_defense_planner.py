"""Pruebas unitarias de la estrategia, esquema y planificadores exclusivos V2 (3 preguntas)."""
from datetime import datetime, timezone
import json
from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.domain.entities.defense_enums import JuryProfile
from app.domain.entities.fdc_analysis import (
    AcademicSynthesis,
    CoherenceFinding,
    DefenseGap,
    ExecutionMetrics,
    FdcAnalysis,
)
from app.domain.entities.fdc_document import FdcType, Modality
from app.domain.entities.project import Author, Project, ProjectStatus
from app.domain.factories.jury_strategy_factory import JuryStrategyFactory
from app.domain.ports.defense_ai_ports import DefensePreparationInput
from app.domain.strategies.aura_v2_defense_policy import (
    V2_MAIN_QUESTION_COUNT,
    V2_THEMATIC_AXES,
    AuraV2DefensePolicy,
)
from app.infrastructure.adapters.gemini_v2_defense_schemas import (
    V2DefenseSessionPlanSchema,
)
from app.infrastructure.adapters.heuristic_defense_dialog_adapter import (
    HeuristicDefenseDialogAdapter,
)
from app.infrastructure.adapters.v2_defense_planner_adapter import (
    HEURISTIC_V2_PLANNER_MODEL,
    FallbackV2SessionPlannerAdapter,
    GeminiV2DefensePlannerAdapter,
    HeuristicV2DefensePlannerAdapter,
)


def _sample_preparation_input(team: bool = False) -> DefensePreparationInput:
    now = datetime.now(timezone.utc)
    authors = [Author(full_name="Ana María Pérez", student_code="1098")]
    if team:
        authors.append(Author(full_name="Carlos Andrés Gómez", student_code="1099"))
    project = Project(
        id=uuid4(),
        title="Sistema inteligente de evaluación académica para sustentaciones UTS",
        academic_program="Ingeniería de Sistemas",
        modality=Modality.DESARROLLO_TECNOLOGICO,
        authors=authors,
        status=ProjectStatus.ANALYZED,
        created_at=now,
        updated_at=now,
    )
    analysis = FdcAnalysis(
        id=uuid4(),
        fdc_document_id=uuid4(),
        strategy_name="fdc_125_final_report",
        model_name="fake-model",
        schema_version="v1",
        overall_coherence_level="ALTA",
        coherence_findings=[
            CoherenceFinding(
                alignment_axis="OBJETIVOS_METODOLOGIA",
                status="ALINEADO",
                analysis="Objetivos claros y consistentes.",
                document_evidence="Sección 3 del F-DC-125.",
            )
        ],
        detected_gaps=[
            DefenseGap(
                thematic_axis="RESULTADOS",
                severity="MEDIA",
                gap_description="Falta detallar margen de error de las pruebas.",
                suggested_defense_angle="Indagar métricas de validación empírica.",
            )
        ],
        academic_synthesis=AcademicSynthesis(
            central_problem="Baja retroalimentación estructurada en ensayos de sustentación.",
            research_question="¿Cómo apoyar la preparación de sustentaciones en las UTS?",
            justification_summary="Fortalece la preparación académica de los estudiantes UTS.",
            general_objective="Desarrollar una plataforma inteligente de sustentación oral.",
            specific_objectives=["Analizar F-DC-125", "Evaluar respuestas orales"],
            research_type_and_approach="Desarrollo tecnológico con arquitectura limpia",
            phases_or_stages=["Análisis", "Diseño", "Implementación", "Validación"],
            technologies_and_instruments=["FastAPI", "React", "SQLAlchemy", "Edge TTS"],
            validation_scope="Pruebas funcionales con 20 estudiantes de Ingeniería.",
            results_and_conclusions_summary="Reducción de tiempos de retroalimentación.",
        ),
        execution_metrics=ExecutionMetrics(latency_ms=120, model_used="fake-model"),
        created_at=now,
    )
    return DefensePreparationInput(
        project=project,
        fdc_type=FdcType.FDC_125,
        analysis=analysis,
        jury_strategy=JuryStrategyFactory.create(JuryProfile.ESTANDAR_UTS),
    )


def test_v2_schema_requires_exactly_three_questions() -> None:
    valid_payload = {
        "questions": [
            {
                "index": 0,
                "thematic_axis": "PROBLEMA_Y_FUNDAMENTACION",
                "question_text": "¿Qué problemática central abordaste y qué referentes sustentan tu solución?",
                "evaluation_focus": "Dominio del problema y marco referencial.",
                "source_section": "Planteamiento del problema · F-DC-125",
            },
            {
                "index": 1,
                "thematic_axis": "METODOLOGIA_Y_DESARROLLO",
                "question_text": "¿Cómo aplicaste la arquitectura limpia y FastAPI para cumplir tus objetivos?",
                "evaluation_focus": "Coherencia metodológica y técnica.",
                "source_section": "Metodología y desarrollo · F-DC-125",
            },
            {
                "index": 2,
                "thematic_axis": "RESULTADOS_Y_VALIDACION",
                "question_text": "¿Qué métricas arrojó la validación con los 20 estudiantes de Ingeniería?",
                "evaluation_focus": "Evidencia empírica de validación.",
                "source_section": "Resultados y validación · F-DC-125",
            },
        ],
        "custom_vocabulary": ["FastAPI", "SQLAlchemy", "F-DC-125"],
    }
    parsed = V2DefenseSessionPlanSchema.model_validate(valid_payload)
    assert len(parsed.questions) == 3

    with pytest.raises(ValidationError):
        V2DefenseSessionPlanSchema.model_validate({**valid_payload, "questions": valid_payload["questions"][:2]})

    with pytest.raises(ValidationError):
        V2DefenseSessionPlanSchema.model_validate(
            {**valid_payload, "questions": [*valid_payload["questions"], valid_payload["questions"][0]]}
        )


def test_gemini_v2_planner_executes_single_call_without_four_questions_prompt() -> None:
    calls: list[dict] = []
    fake_json = json.dumps(
        {
            "questions": [
                {
                    "index": 0,
                    "thematic_axis": "PROBLEMA_Y_FUNDAMENTACION",
                    "question_text": "¿Qué necesidad real en las UTS motivó este proyecto y qué referentes usaron?",
                    "evaluation_focus": "Pertinencia y fundamentación teórica.",
                    "source_section": "Problema y marco teórico · F-DC-125",
                },
                {
                    "index": 1,
                    "thematic_axis": "METODOLOGIA_Y_DESARROLLO",
                    "question_text": "¿Cómo estructuraron las fases de desarrollo y las herramientas elegidas?",
                    "evaluation_focus": "Aplicación metodológica.",
                    "source_section": "Metodología · F-DC-125",
                },
                {
                    "index": 2,
                    "thematic_axis": "RESULTADOS_Y_VALIDACION",
                    "question_text": "¿Qué hallazgos principales obtuvieron en la validación funcional?",
                    "evaluation_focus": "Resultados comprobables y conclusiones.",
                    "source_section": "Resultados · F-DC-125",
                },
            ],
            "custom_vocabulary": ["FastAPI", "UTS", "Clean Architecture"],
        }
    )

    class _FakeInteractions:
        def create(self, **kwargs):
            calls.append(kwargs)
            return SimpleNamespace(output_text=fake_json)

    fake_client = SimpleNamespace(interactions=_FakeInteractions())
    adapter = GeminiV2DefensePlannerAdapter(
        api_key="fake-key",
        model="gemini-3.5-flash-lite",
        fallback_models=[],
        max_retries=0,
        client_factory=lambda: fake_client,
    )

    result = adapter.generate_v2_session_plan(_sample_preparation_input(team=True))
    assert len(calls) == 1
    assert "4 preguntas" not in calls[0]["system_instruction"].lower()
    assert len(result.questions) == V2_MAIN_QUESTION_COUNT
    assert tuple(q.thematic_axis for q in result.questions) == V2_THEMATIC_AXES
    assert result.questions[0].source_section == "Problema y marco teórico · F-DC-125"
    assert result.questions[0].evaluation_focus == "Pertinencia y fundamentación teórica."
    assert "Clean Architecture" in result.custom_vocabulary


def test_invalid_order_or_duplicate_axes_triggers_v2_fallback() -> None:
    bad_json = json.dumps(
        {
            "questions": [
                {
                    "index": 2,
                    "thematic_axis": "RESULTADOS_Y_VALIDACION",
                    "question_text": "¿Qué hallazgos principales obtuvieron en la validación funcional?",
                    "evaluation_focus": "Resultados comprobables y conclusiones.",
                    "source_section": "Resultados · F-DC-125",
                },
                {
                    "index": 0,
                    "thematic_axis": "PROBLEMA_Y_FUNDAMENTACION",
                    "question_text": "¿Qué necesidad real en las UTS motivó este proyecto y qué referentes usaron?",
                    "evaluation_focus": "Pertinencia y fundamentación teórica.",
                    "source_section": "Problema · F-DC-125",
                },
                {
                    "index": 1,
                    "thematic_axis": "PROBLEMA_Y_FUNDAMENTACION",
                    "question_text": "¿Cómo estructuraron las fases de desarrollo y las herramientas elegidas?",
                    "evaluation_focus": "Aplicación metodológica.",
                    "source_section": "Metodología · F-DC-125",
                },
            ],
            "custom_vocabulary": ["FastAPI"],
        }
    )

    class _FakeInteractions:
        def create(self, **_kwargs):
            return SimpleNamespace(output_text=bad_json)

    gemini = GeminiV2DefensePlannerAdapter(
        api_key="fake-key",
        model="gemini-3.5-flash-lite",
        fallback_models=[],
        max_retries=0,
        client_factory=lambda: SimpleNamespace(interactions=_FakeInteractions()),
    )
    fallback = FallbackV2SessionPlannerAdapter(
        primary=gemini,
        secondary=HeuristicV2DefensePlannerAdapter(AuraV2DefensePolicy()),
    )
    res = fallback.generate_v2_session_plan(_sample_preparation_input(team=False))
    assert res.model_used == HEURISTIC_V2_PLANNER_MODEL
    assert [q.index for q in res.questions] == [0, 1, 2]
    assert tuple(q.thematic_axis for q in res.questions) == V2_THEMATIC_AXES


def test_heuristic_v2_planner_and_fallback_preserve_v1_four_questions() -> None:
    payload = _sample_preparation_input(team=False)

    class _FailingPrimary:
        def generate_v2_session_plan(self, _payload):
            raise RuntimeError("simulated Gemini outage")

    fallback = FallbackV2SessionPlannerAdapter(
        primary=_FailingPrimary(),
        secondary=HeuristicV2DefensePlannerAdapter(AuraV2DefensePolicy()),
    )
    v2_result = fallback.generate_v2_session_plan(payload)
    assert v2_result.model_used == HEURISTIC_V2_PLANNER_MODEL
    assert len(v2_result.questions) == 3
    assert tuple(q.thematic_axis for q in v2_result.questions) == V2_THEMATIC_AXES
    assert all(q.source_section and q.evaluation_focus for q in v2_result.questions)
    assert "FastAPI" in v2_result.custom_vocabulary

    # Regresión explícita: V1 conserva sus 4 preguntas base sin recortes.
    v1_result = HeuristicDefenseDialogAdapter().generate_session_plan(payload)
    assert len(v1_result.questions) == 4
