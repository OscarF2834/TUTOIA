"""Pruebas unitarias de FASE 5.5B — Inteligencia académica contextual de AURA V2."""
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
from uuid import uuid4

from app.domain.entities.defense_enums import InputMode, JuryProfile
from app.domain.entities.defense_session import (
    CriterionScoreDetail,
    DefenseTurn,
    PlannedQuestion,
    TurnRubricEvaluation,
    _compose_prompt_with_transition,
)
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
from app.domain.ports.defense_ai_ports import DefensePreparationInput, TurnEvaluationInput
from app.domain.strategies.aura_v2_defense_policy import (
    V2_AXIS_ANGLES,
    V2_THEMATIC_AXES,
    AuraV2DefensePolicy,
    resolve_v2_angle_indices,
)
from app.infrastructure.adapters.gemini_defense_dialog_adapter import (
    GeminiDefenseDialogAdapter,
)
from app.infrastructure.adapters.heuristic_defense_dialog_adapter import (
    HeuristicDefenseDialogAdapter,
)
from app.infrastructure.adapters.json_rubric_provider_adapter import JsonRubricProviderAdapter
from app.infrastructure.adapters.v2_defense_planner_adapter import (
    HEURISTIC_V2_PLANNER_MODEL,
    HeuristicV2DefensePlannerAdapter,
)


def _make_prep_input(
    *,
    team: bool = False,
    sparse: bool = False,
    session_seed: str | None = None,
    jury_profile: JuryProfile = JuryProfile.ESTANDAR_UTS,
) -> DefensePreparationInput:
    now = datetime.now(timezone.utc)
    authors = [Author(full_name="Ana María Pérez", student_code="1098")]
    if team:
        authors.append(Author(full_name="Carlos Andrés Gómez", student_code="1099"))
    project = Project(
        id=uuid4(),
        title="Plataforma analítica de monitoreo energético para laboratorios UTS",
        academic_program="Ingeniería de Sistemas",
        modality=Modality.DESARROLLO_TECNOLOGICO,
        authors=authors,
        status=ProjectStatus.ANALYZED,
        created_at=now,
        updated_at=now,
    )
    if sparse:
        synthesis = AcademicSynthesis(
            central_problem="",
            research_question=None,
            justification_summary="",
            general_objective="",
            specific_objectives=[],
            research_type_and_approach="",
            phases_or_stages=[],
            technologies_and_instruments=[],
            validation_scope=None,
            results_and_conclusions_summary=None,
        )
        gaps: list[DefenseGap] = []
    else:
        synthesis = AcademicSynthesis(
            central_problem="alto consumo no supervisado en bancos de prueba",
            research_question="¿Cómo monitorear el consumo energético en tiempo real?",
            justification_summary="Optimiza costos operativos en laboratorios.",
            general_objective="implementar monitoreo energético en tiempo real",
            specific_objectives=["Integrar sensores", "Construir tablero web"],
            research_type_and_approach="desarrollo tecnológico iterativo",
            phases_or_stages=["Diagnóstico", "Integración IoT", "Validación"],
            technologies_and_instruments=["ESP32", "MQTT", "InfluxDB", "FastAPI"],
            validation_scope="tres laboratorios piloto durante cuatro semanas",
            results_and_conclusions_summary="reducción del 14 por ciento en picos de demanda",
        )
        gaps = [
            DefenseGap(
                thematic_axis="METODOLOGIA_Y_DESARROLLO",
                severity="MEDIA",
                gap_description="falta justificar la frecuencia de muestreo MQTT",
                suggested_defense_angle="Indagar criterio de muestreo y latencia.",
            ),
            DefenseGap(
                thematic_axis="RESULTADOS_Y_VALIDACION",
                severity="ALTA",
                gap_description="ausencia de pruebas de carga con cortes de red",
                suggested_defense_angle="Cuestionar resiliencia offline del nodo ESP32.",
            ),
        ]

    analysis = FdcAnalysis(
        id=uuid4(),
        fdc_document_id=uuid4(),
        strategy_name="fdc_125_final_report",
        model_name="fake-model",
        schema_version="v1",
        overall_coherence_level="MEDIA",
        coherence_findings=[
            CoherenceFinding(
                alignment_axis="OBJETIVOS_METODOLOGIA",
                status="ALINEADO",
                analysis="Consistente.",
                document_evidence="Sección 3.",
            )
        ],
        detected_gaps=gaps,
        academic_synthesis=synthesis,
        execution_metrics=ExecutionMetrics(latency_ms=80, model_used="fake-model"),
        created_at=now,
    )
    return DefensePreparationInput(
        project=project,
        fdc_type=FdcType.FDC_125,
        analysis=analysis,
        jury_strategy=JuryStrategyFactory.create(jury_profile),
        session_seed=session_seed,
    )


def _find_seeds_for_variant(axis_pos: int, target_variant: int) -> str:
    for i in range(200):
        seed = f"session-seed-{i}"
        if resolve_v2_angle_indices(seed)[axis_pos] == target_variant:
            return seed
    raise AssertionError(f"No se encontró semilla para eje {axis_pos} variante {target_variant}")


def test_policy_prompts_use_evaluation_objectives_not_fixed_questions() -> None:
    policy = AuraV2DefensePolicy()
    prep = _make_prep_input(session_seed="seed-objetivos-1")
    arc = policy.build_v2_question_arc(prep.project, session_seed=prep.session_seed)

    assert "OBJETIVOS DE EVALUACIÓN" in arc
    assert "nunca copiando ni parafraseando literalmente" in arc
    assert "Prohibido inventar herramientas, cifras, fases o hallazgos" in arc
    for axis in V2_THEMATIC_AXES:
        assert axis in arc
    # Ya no debe contener la redacción fija antigua en forma de pregunta literal.
    assert "pregunta qué problemática real abordaron" not in arc
    assert "indaga cómo aplicaron la metodología, arquitectura, herramientas o fases" not in arc
    assert "indaga qué resultados concretos obtuvieron en pruebas o validación" not in arc


def test_heuristic_variants_are_contextualized_and_do_not_invent_missing_data(caplog) -> None:
    planner = HeuristicV2DefensePlannerAdapter()

    # Con documento rico: usa elementos reales del F-DC-125 y varía entre sesiones.
    q1_variants = set()
    with caplog.at_level(logging.INFO, logger="tutoia.ai.v2.planner"):
        for v in range(3):
            seed = _find_seeds_for_variant(1, v)
            res = planner.generate_v2_session_plan(_make_prep_input(session_seed=seed))
            assert res.model_used == HEURISTIC_V2_PLANNER_MODEL
            assert len(res.questions) == 3
            assert tuple(q.thematic_axis for q in res.questions) == V2_THEMATIC_AXES
            q1_variants.add(res.questions[1].question_text)
    assert len(q1_variants) == 3
    assert any("fallback=true" in rec.message for rec in caplog.records)

    # Verifica que se inyecten datos reales (sin inventar nombres ajenos).
    v0_seed = _find_seeds_for_variant(1, 0)
    rich_res = planner.generate_v2_session_plan(_make_prep_input(session_seed=v0_seed))
    assert "ESP32" in rich_res.questions[1].question_text or "MQTT" in rich_res.questions[1].question_text

    # Con documento mínimo/vacío: no inventa tecnologías, fases ni vacíos inexistentes.
    for v in range(3):
        seed = _find_seeds_for_variant(1, v)
        sparse_res = planner.generate_v2_session_plan(_make_prep_input(sparse=True, session_seed=seed))
        joined = " ".join(q.question_text for q in sparse_res.questions)
        assert "ESP32" not in joined
        assert "MQTT" not in joined
        assert "InfluxDB" not in joined
        assert "14 por ciento" not in joined
        assert "El análisis señala una observación" not in joined


def test_angle_variety_across_sessions_and_determinism_on_retry() -> None:
    policy = AuraV2DefensePolicy()
    distinct_tuples = {
        policy.selected_angles(f"nueva-sesion-{i}") for i in range(40)
    }
    assert len(distinct_tuples) >= 3
    for angles in distinct_tuples:
        for idx, axis in enumerate(V2_THEMATIC_AXES):
            assert angles[idx] in V2_AXIS_ANGLES[axis]

    # Reintento con la misma semilla produce exactamente el mismo plan.
    planner = HeuristicV2DefensePlannerAdapter(policy)
    first = planner.generate_v2_session_plan(_make_prep_input(session_seed="idem-key-xyz"))
    second = planner.generate_v2_session_plan(_make_prep_input(session_seed="idem-key-xyz"))
    assert [q.question_text for q in first.questions] == [q.question_text for q in second.questions]


def test_compose_prompt_eliminates_declarative_transition_duplication() -> None:
    # Caso real del informe: transición afirmativa que parafrasea toda la pregunta sin ¿?.
    transition_dup = (
        "Ahora miremos cómo aplicaron las fases metodológicas, la arquitectura de software "
        "y las herramientas tecnológicas para cumplir con los objetivos propuestos en el proyecto."
    )
    next_q = (
        "Cuéntenme cómo aplicaron las fases metodológicas, la arquitectura de software "
        "y las herramientas tecnológicas para cumplir con los objetivos propuestos en el proyecto."
    )
    assert _compose_prompt_with_transition(transition_dup, next_q) == next_q

    # Caso mixto: conserva la reacción breve y descarta la oración anticipatoria duplicada.
    transition_mixed = (
        "Buen punto, Ana. Ahora miremos cómo aplicaron las fases metodológicas, "
        "la arquitectura de software y las herramientas tecnológicas para cumplir los objetivos."
    )
    composed = _compose_prompt_with_transition(transition_mixed, next_q)
    assert composed.startswith("Buen punto, Ana.")
    assert composed.endswith(next_q)
    assert "Ahora miremos cómo aplicaron" not in composed

    # Caso sano: reacción breve sin solapamiento se conserva intacta.
    genuine = "Gracias, Ana, queda clara la delimitación del problema."
    fresh_q = "¿Qué métricas validaron en los tres laboratorios piloto?"
    assert _compose_prompt_with_transition(genuine, fresh_q) == f"{genuine} {fresh_q}"


def test_eval_prompt_hides_next_question_text_and_includes_previous_turns() -> None:
    prep = _make_prep_input(session_seed="eval-test")
    rubric_path = Path(__file__).resolve().parents[2] / "app" / "data" / "rubrica_uts.json"
    rubric = JsonRubricProviderAdapter(rubric_path).get_rubric()
    now = datetime.now(timezone.utc)
    prev_turn = DefenseTurn(
        id=uuid4(),
        session_id=uuid4(),
        turn_number=1,
        question_index=0,
        is_follow_up=False,
        thematic_axis="PROBLEMA_Y_FUNDAMENTACION",
        aura_question_text="¿Por qué eligieron ESP32?",
        student_transcript="Usamos ESP32 por bajo costo y conectividad WiFi en los laboratorios.",
        input_mode=InputMode.AUDIO,
        rubric_scores=TurnRubricEvaluation(
            weighted_score=3.4,
            criteria=[
                CriterionScoreDetail(
                    code="pertinencia",
                    label="Pertinencia",
                    weight=0.25,
                    score=4.0,
                    rationale="Bien enfocado.",
                ),
                CriterionScoreDetail(
                    code="fundamentacion",
                    label="Fundamentación",
                    weight=0.25,
                    score=2.8,
                    rationale="Faltan métricas comparativas.",
                ),
            ],
        ),
        turn_feedback="Buen punto inicial.",
        needs_follow_up=False,
        latency_ms=120,
        created_at=now,
    )
    next_q_text = "¿Qué pruebas de carga ejecutaron con cortes de red en los tres laboratorios?"
    payload = TurnEvaluationInput(
        project=prep.project,
        fdc_type=FdcType.FDC_125,
        analysis=prep.analysis,
        rubric=rubric,
        jury_strategy=prep.jury_strategy,
        question=PlannedQuestion(
            index=1,
            thematic_axis="METODOLOGIA_Y_DESARROLLO",
            question_text="¿Cómo resolvieron el muestreo MQTT?",
            evaluation_focus="Justificación técnica del muestreo.",
            source_section="Metodología · F-DC-125",
        ),
        asked_text="¿Cómo resolvieron el muestreo MQTT?",
        student_transcript="Configuramos el envío cada cinco segundos hacia InfluxDB desde cada nodo.",
        is_follow_up_turn=False,
        previous_turns=[prev_turn],
        next_planned_question=PlannedQuestion(
            index=2,
            thematic_axis="RESULTADOS_Y_VALIDACION",
            question_text=next_q_text,
            evaluation_focus="Resiliencia de validación.",
            source_section="Resultados · F-DC-125",
        ),
    )

    prompt = GeminiDefenseDialogAdapter._build_eval_prompt(payload, "Ana")
    _, json_part = prompt.split("Datos del turno:\n", 1)
    data = json.loads(json_part)

    assert "siguiente_pregunta_planeada" not in data
    assert next_q_text not in prompt
    assert data["siguiente_eje"] == "RESULTADOS_Y_VALIDACION"
    assert len(data["historial_turnos_previos"]) == 1
    assert data["historial_turnos_previos"][0]["criterios_a_reforzar"] == ["fundamentacion"]
    assert "ESP32" in data["historial_turnos_previos"][0]["resumen_respuesta"]


def test_v1_regression_keeps_four_questions() -> None:
    v1_plan = HeuristicDefenseDialogAdapter().generate_session_plan(_make_prep_input())
    assert len(v1_plan.questions) == 4
