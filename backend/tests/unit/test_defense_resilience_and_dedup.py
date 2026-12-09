"""Pruebas unitarias de contingencia heurística, fallback Gemini y deduplicación de preguntas."""
from datetime import datetime, timezone
import json
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from app.application.observers.event_bus import InMemoryEventBus
from app.core.container import Container
from app.core.settings import Settings
from app.domain.entities.defense_enums import DefenseStateStatus, JuryProfile
from app.domain.entities.defense_session import DefenseSession, PlannedQuestion
from app.domain.entities.fdc_analysis import (
    AcademicSynthesis,
    CoherenceFinding,
    DefenseGap,
    ExecutionMetrics,
    FdcAnalysis,
)
from app.domain.entities.fdc_document import FdcType, Modality
from app.domain.entities.project import Author, Project, ProjectStatus
from app.domain.entities.rubric import RubricCriterion, RubricDefinition
from app.domain.events.defense_events import DefenseAiFallbackTriggeredEvent
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.factories.jury_strategy_factory import JuryStrategyFactory
from app.domain.ports.defense_ai_ports import DefensePreparationInput, TurnEvaluationInput
from app.infrastructure.adapters.fallback_defense_dialog_adapter import FallbackDefenseDialogAdapter
from app.infrastructure.adapters.gemini_defense_dialog_adapter import GeminiDefenseDialogAdapter
from app.infrastructure.adapters.heuristic_defense_dialog_adapter import (
    HEURISTIC_DIALOG_MODEL,
    HeuristicDefenseDialogAdapter,
)


def _sample_inputs(fdc_type: FdcType = FdcType.FDC_124) -> tuple[Project, FdcAnalysis, RubricDefinition]:
    now = datetime.now(timezone.utc)
    project = Project(
        id=uuid4(),
        title="TutoIA plataforma inteligente",
        academic_program="Ingeniería de Sistemas",
        modality=Modality.DESARROLLO_TECNOLOGICO,
        authors=[Author("pedro perez"), Author("oscar gomez")],
        status=ProjectStatus.ANALYZED,
        created_at=now,
        updated_at=now,
    )
    analysis = FdcAnalysis(
        id=uuid4(),
        fdc_document_id=uuid4(),
        strategy_name="Fdc124ProposalStrategy",
        model_name="gemini-3.5-flash-lite",
        schema_version="1.0",
        academic_synthesis=AcademicSynthesis(
            central_problem="Falta retroalimentación previa en sustentaciones UTS.",
            research_question="¿Cómo apoyar las sustentaciones?",
            justification_summary="Mejora la preparación académica.",
            general_objective="Desarrollar una plataforma inteligente con avatar AURA.",
            specific_objectives=["Analizar documentos FDC.", "Evaluar respuestas orales."],
            research_type_and_approach="Desarrollo tecnológico iterativo",
            phases_or_stages=["Análisis", "Diseño", "Validación"],
            technologies_and_instruments=["FastAPI", "React", "Gemini"],
            validation_scope="Prueba piloto con proyectos reales.",
            results_and_conclusions_summary="Prototipo funcional validado.",
        ),
        overall_coherence_level="ALTA",
        coherence_findings=[CoherenceFinding("PROBLEMA_OBJETIVOS", "SOLIDO", "Coherente.", "Sección 2.")],
        detected_gaps=[DefenseGap("METODOLOGIA", "MEDIA", "Definir muestra.", "Preguntar por muestra.")],
        execution_metrics=ExecutionMetrics(latency_ms=100),
        created_at=now,
    )
    rubric = RubricDefinition(
        name="UTS",
        period="2026",
        criteria=[
            RubricCriterion("pertinencia", "Pertinencia", 0.30, ""),
            RubricCriterion("coherencia", "Coherencia", 0.25, ""),
            RubricCriterion("fundamentacion", "Fundamentación", 0.25, ""),
            RubricCriterion("metodologia", "Metodología", 0.20, ""),
        ],
    )
    return project, analysis, rubric


def test_heuristic_dialog_adapter_plans_and_evaluates_by_stage() -> None:
    adapter = HeuristicDefenseDialogAdapter()
    project, analysis, rubric = _sample_inputs(FdcType.FDC_124)
    strategy = JuryStrategyFactory.create(JuryProfile.ESTANDAR_UTS)

    plan_124 = adapter.generate_session_plan(
        DefensePreparationInput(project, FdcType.FDC_124, analysis, strategy)
    )
    assert plan_124.model_used == HEURISTIC_DIALOG_MODEL
    assert len(plan_124.questions) == 4
    assert "planean" in plan_124.questions[2].question_text

    plan_125 = adapter.generate_session_plan(
        DefensePreparationInput(project, FdcType.FDC_125, analysis, strategy)
    )
    assert "aplicaron" in plan_125.questions[2].question_text

    strong = adapter.evaluate_turn(
        TurnEvaluationInput(
            project=project,
            fdc_type=FdcType.FDC_124,
            analysis=analysis,
            rubric=rubric,
            jury_strategy=strategy,
            question=plan_124.questions[0],
            asked_text=plan_124.questions[0].question_text,
            student_transcript=(
                "Nosotros planeamos desarrollar la plataforma mediante arquitectura limpia y FastAPI "
                "porque en las UTS existe una necesidad clara en el proceso de sustentación y vamos a validar el prototipo."
            ),
            is_follow_up_turn=False,
            previous_turns=[],
        )
    )
    assert strong.model_used == HEURISTIC_DIALOG_MODEL
    assert "?" not in strong.transition_message
    assert all(0.0 <= pair[0] <= 5.0 for pair in strong.criterion_scores.values())
    assert strong.ai_recommends_follow_up is False

    weak = adapter.evaluate_turn(
        TurnEvaluationInput(
            project=project,
            fdc_type=FdcType.FDC_124,
            analysis=analysis,
            rubric=rubric,
            jury_strategy=JuryStrategyFactory.create(JuryProfile.TECNICO_RIGUROSO),
            question=plan_124.questions[0],
            asked_text=plan_124.questions[0].question_text,
            student_transcript="Solo hicimos unas pruebas basicas.",
            is_follow_up_turn=False,
            previous_turns=[],
        )
    )
    assert weak.ai_recommends_follow_up is True
    assert weak.follow_up_question is not None


def test_fallback_dialog_adapter_degrades_to_heuristic_and_emits_event() -> None:
    events: list[DefenseAiFallbackTriggeredEvent] = []
    bus = InMemoryEventBus()
    bus.subscribe(DefenseAiFallbackTriggeredEvent, events.append)

    class _BrokenGemini:
        def generate_session_plan(self, _payload):
            raise AiProviderUnavailableError("503 high demand")

        def evaluate_turn(self, _payload):
            raise AiProviderUnavailableError("429 rate limit")

    project, analysis, rubric = _sample_inputs()
    strategy = JuryStrategyFactory.create(JuryProfile.ESTANDAR_UTS)
    adapter = FallbackDefenseDialogAdapter(
        primary=_BrokenGemini(),
        secondary=HeuristicDefenseDialogAdapter(),
        on_fallback=lambda op, err, model: bus.publish(
            DefenseAiFallbackTriggeredEvent(op, err, model, datetime.now(timezone.utc))
        ),
    )

    plan = adapter.generate_session_plan(DefensePreparationInput(project, FdcType.FDC_124, analysis, strategy))
    assert plan.model_used == HEURISTIC_DIALOG_MODEL

    eval_res = adapter.evaluate_turn(
        TurnEvaluationInput(
            project, FdcType.FDC_124, analysis, rubric, strategy, plan.questions[0],
            plan.questions[0].question_text, "Vamos a desarrollar el proyecto.", False, [],
        )
    )
    assert eval_res.model_used == HEURISTIC_DIALOG_MODEL
    assert [e.operation for e in events] == ["generate_session_plan", "evaluate_turn"]


def test_gemini_dialog_adapter_falls_back_to_models_generate_content() -> None:
    plan_json = json.dumps({
        "questions": [
            {"index": 0, "thematic_axis": "PROBLEMA", "question_text": "¿Qué problema abordan en su propuesta?", "evaluation_focus": "Claridad del problema."},
            {"index": 1, "thematic_axis": "FUNDAMENTACION", "question_text": "¿Por qué eligieron este enfoque?", "evaluation_focus": "Justificación técnica."},
            {"index": 2, "thematic_axis": "METODOLOGIA_O_PLAN", "question_text": "¿Cómo organizaron las fases?", "evaluation_focus": "Plan metodológico."},
            {"index": 3, "thematic_axis": "RESULTADOS_O_VALIDACION", "question_text": "¿Cómo validarán el prototipo?", "evaluation_focus": "Criterios de validación."},
        ],
        "custom_vocabulary": ["TutoIA"],
    })
    generate_calls: list[str] = []
    fake_client = SimpleNamespace(
        interactions=SimpleNamespace(create=lambda **_kw: (_ for _ in ()).throw(AttributeError("no interactions"))),
        models=SimpleNamespace(
            generate_content=lambda **kw: (generate_calls.append(kw["model"]), SimpleNamespace(text=plan_json))[1]
        ),
    )
    project, analysis, _ = _sample_inputs()
    adapter = GeminiDefenseDialogAdapter(
        "k",
        "gemini-3.5-flash-lite",
        ["gemini-2.5-flash"],
        client_factory=lambda: fake_client,
    )
    plan = adapter.generate_session_plan(
        DefensePreparationInput(project, FdcType.FDC_124, analysis, JuryStrategyFactory.create(JuryProfile.ESTANDAR_UTS))
    )
    assert len(plan.questions) == 4
    assert generate_calls == ["gemini-3.5-flash-lite"]


def test_defense_session_deduplicates_question_inside_transition_message() -> None:
    q0 = PlannedQuestion(0, "PROBLEMA", "¿Cuál es el problema?", "Claridad")
    q2 = PlannedQuestion(
        2,
        "METODOLOGIA_O_PLAN",
        "Entiendo lo que plantean. ¿Cómo planean articular sus objetivos específicos con el plan de actividades y las fases del desarrollo tecnológico?",
        "Coherencia",
    )
    session = DefenseSession(
        id=uuid4(),
        fdc_document_id=uuid4(),
        jury_profile=JuryProfile.ESTANDAR_UTS,
        state=DefenseStateStatus.EVALUATING_TURN,
        current_question_index=0,
        planned_questions=[q0, q2],
        custom_vocabulary=[],
        created_at=datetime.now(timezone.utc),
    )
    duplicated_transition = (
        "Muy bien, Pedro y Oscar, excelente desglose de los aportes de su propuesta. "
        "Ahora miremos cómo se vincula todo esto con la ruta de trabajo metodológica. "
        "Cuéntame, ¿cómo planean articular sus objetivos específicos con el plan de actividades "
        "y las fases del desarrollo tecnológico?"
    )
    session.advance_to_next_question(duplicated_transition)
    prompt = session.active_prompt_text([])
    assert prompt == duplicated_transition
    assert prompt.count("articular sus objetivos específicos") == 1
    assert prompt in session.authorized_tts_texts([])

    session.planned_questions[1] = PlannedQuestion(
        2,
        "METODOLOGIA_O_PLAN",
        "¿Qué fases definieron en el cronograma?",
        "Plan",
        transition_message="Muy bien Pedro. ¿Algo más que agregar? Pasemos al diseño.",
    )
    cleaned_prompt = session.active_prompt_text([])
    assert cleaned_prompt == "Muy bien Pedro. Pasemos al diseño. ¿Qué fases definieron en el cronograma?"
    assert cleaned_prompt in session.authorized_tts_texts([])


def test_container_wraps_dialog_adapter_with_heuristic_fallback(tmp_path: Path) -> None:
    settings = Settings(
        DATABASE_URL="sqlite:///:memory:",
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path,
    )
    cont = Container(settings=settings)
    assert isinstance(cont.dialog_adapter, FallbackDefenseDialogAdapter)
    assert isinstance(cont.dialog_adapter._secondary, HeuristicDefenseDialogAdapter)
