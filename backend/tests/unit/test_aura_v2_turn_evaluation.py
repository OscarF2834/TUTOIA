"""Pruebas unitarias para evaluación conversacional de turnos V2 (Fase 5.3C)."""
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.application.dto.aura_v2_turn_dtos import SubmitV2TurnCommand
from app.application.dto.fdc_ingestion_dto import FdcUploadCommand
from app.application.observers.event_bus import InMemoryEventBus
from app.application.use_cases.submit_v2_defense_turn import SubmitV2DefenseTurnUseCase
from app.core.container import Container
from app.core.settings import Settings
from app.domain.entities.defense_enums import (
    DefenseStateStatus,
    InputMode,
    JuryProfile,
)
from app.domain.entities.defense_session import DefenseSession, PlannedQuestion
from app.domain.entities.fdc_document import FdcType
from app.domain.events.defense_events import DefenseSessionCompletedEvent, DefenseTurnEvaluatedEvent
from app.domain.exceptions.defense_exceptions import (
    DefenseSessionNotFoundError,
    InvalidDefenseStateTransitionError,
    TranscriptTooShortError,
)
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError, AiResponseValidationError
from app.domain.ports.defense_ai_ports import TurnEvaluationInput, TurnEvaluationResult
from app.infrastructure.db.repositories.sqlalchemy_defense_repository import SqlAlchemyDefenseRepository
from app.infrastructure.db.repositories.sqlalchemy_fdc_repositories import (
    SqlAlchemyFdcAnalysisRepository,
    SqlAlchemyFdcDocumentRepository,
    SqlAlchemyProjectRepository,
    SqlAlchemyUnitOfWork,
)
from tests.conftest import FakeAiAnalyzer, FDC_125_LINES, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


class ProgrammableDialogFake(FakeDefenseDialogAdapter):
    """Doble de prueba que permite simular criterios faltantes o caídas del proveedor."""

    def __init__(self, *, weak_first_turn: bool = False, always_weak: bool = False) -> None:
        super().__init__(weak_first_turn=weak_first_turn)
        self.always_weak = always_weak
        self.fail_mode: str | None = None

    def evaluate_turn(self, payload: TurnEvaluationInput) -> TurnEvaluationResult:
        if self.fail_mode == "exception":
            raise RuntimeError("Fallo simulado de conectividad con Gemini")
        if self.fail_mode == "missing_criterion":
            self.eval_calls.append(payload)
            return TurnEvaluationResult(
                criterion_scores={"pertinencia": (4.0, "Ok."), "coherencia": (4.0, "Ok.")},
                turn_feedback="Incompleto",
                strengths=[],
                improvements=[],
                ai_recommends_follow_up=False,
                follow_up_question=None,
                transition_message="Continuemos.",
                model_used="fake-broken-model",
                latency_ms=10,
            )
        if self.always_weak:
            self.eval_calls.append(payload)
            return TurnEvaluationResult(
                criterion_scores={
                    "pertinencia": (2.1, "Respuesta incompleta."),
                    "coherencia": (2.3, "Falta estructura."),
                    "fundamentacion": (2.0, "Sin referentes suficientes."),
                    "metodologia": (2.2, "Metodología poco precisa."),
                },
                turn_feedback="Necesitas precisar mejor los detalles metodológicos.",
                strengths=["Aborda el tema."],
                improvements=["Concretar evidencia."],
                ai_recommends_follow_up=True,
                follow_up_question="¿Puedes precisar el indicador exacto utilizado en tu proyecto?",
                transition_message="Pasemos al siguiente eje.",
                model_used="fake-dialog-model",
                latency_ms=25,
            )
        return super().evaluate_turn(payload)


def _setup_session(
    tmp_path,
    *,
    dialog: ProgrammableDialogFake,
    max_follow_ups: int = 1,
    experience_version: str = "v2",
    state: DefenseStateStatus = DefenseStateStatus.LISTENING_STUDENT,
):
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / 'unit_v2_turns.db').as_posix()}",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path,
        DEFENSE_MIN_WORDS=4,
    )
    container = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=dialog,
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
        v2_tts_adapter=FakeTtsAdapter(),
    )
    container.init_db()
    db = container.session_factory()
    doc_bytes = build_pdf(FDC_125_LINES)
    ingest = container.fdc_facade(db).upload(FdcUploadCommand(filename="fdc.pdf", content=doc_bytes, fdc_type=FdcType.FDC_125))
    repo = SqlAlchemyDefenseRepository(db)
    questions = [
        PlannedQuestion(0, "PROBLEMA_Y_FUNDAMENTACION", "¿Cuál es el problema y su base teórica?", "Problema", source_section="Planteamiento"),
        PlannedQuestion(1, "METODOLOGIA_Y_DESARROLLO", "¿Cómo diseñaron la metodología iterativa?", "Metodología", source_section="Metodología"),
        PlannedQuestion(2, "RESULTADOS_Y_VALIDACION", "¿Qué evidencias validan el 94% reportado?", "Resultados", source_section="Resultados"),
    ]
    if experience_version == "v1":
        questions.append(PlannedQuestion(3, "CONCLUSION", "¿Qué conclusiones deja?", "Cierre"))
    session = DefenseSession(
        id=uuid4(),
        fdc_document_id=ingest.document.id,
        state=state,
        jury_profile=JuryProfile.ESTANDAR_UTS,
        planned_questions=questions,
        custom_vocabulary=["TutoIA", "UTS"],
        current_question_index=0,
        created_at=datetime.now(timezone.utc),
        experience_version=experience_version,
        max_follow_ups_per_question=max_follow_ups,
    )
    repo.add_session(session)
    db.commit()

    uc = SubmitV2DefenseTurnUseCase(
        project_repo=SqlAlchemyProjectRepository(db),
        document_repo=SqlAlchemyFdcDocumentRepository(db),
        analysis_repo=SqlAlchemyFdcAnalysisRepository(db),
        defense_repo=repo,
        rubric_provider=container.rubric_provider,
        dialog_port=dialog,
        uow=SqlAlchemyUnitOfWork(db),
        event_bus=container.event_bus,
        min_words=4,
    )
    return container, db, repo, uc, session.id


def test_v2_turn_follow_up_limit_zero_one_and_two(tmp_path) -> None:
    # Caso A: max_follow_ups_per_question = 0 nunca dispara contrapregunta.
    dialog_0 = ProgrammableDialogFake(always_weak=True)
    _, db0, _, uc0, sid0 = _setup_session(tmp_path / "m0", dialog=dialog_0, max_follow_ups=0)
    res0 = uc0.execute(SubmitV2TurnCommand(sid0, 0, False, "Nuestra propuesta aborda la carga operativa docente en las UTS."))
    assert res0.decision == "NEXT_QUESTION"
    assert res0.current_question_index == 1
    assert len(dialog_0.eval_calls) == 1
    db0.close()

    # Caso B: max_follow_ups_per_question = 1 dispara 1 contrapregunta y luego avanza aunque siga débil.
    dialog_1 = ProgrammableDialogFake(always_weak=True)
    _, db1, _, uc1, sid1 = _setup_session(tmp_path / "m1", dialog=dialog_1, max_follow_ups=1)
    r1 = uc1.execute(SubmitV2TurnCommand(sid1, 0, False, "Abordamos la carga operativa en las evaluaciones académicas."))
    assert r1.decision == "FOLLOW_UP"
    assert r1.active_question is not None and r1.active_question.is_follow_up is True
    r2 = uc1.execute(SubmitV2TurnCommand(sid1, 0, True, "El indicador fue medido sobre treinta proyectos piloto."))
    assert r2.decision == "NEXT_QUESTION"
    assert r2.current_question_index == 1
    assert len(dialog_1.eval_calls) == 2
    db1.close()

    # Caso C: max_follow_ups_per_question = 2 permite hasta 2 contrapreguntas en la misma pregunta.
    dialog_2 = ProgrammableDialogFake(always_weak=True)
    _, db2, _, uc2, sid2 = _setup_session(tmp_path / "m2", dialog=dialog_2, max_follow_ups=2)
    t1 = uc2.execute(SubmitV2TurnCommand(sid2, 0, False, "Respuesta inicial débil sobre el planteamiento central."))
    assert t1.decision == "FOLLOW_UP"
    t2 = uc2.execute(SubmitV2TurnCommand(sid2, 0, True, "Primera aclaración todavía parcial sobre el problema."))
    assert t2.decision == "FOLLOW_UP"
    assert t2.follow_ups_used_on_question == 1
    t3 = uc2.execute(SubmitV2TurnCommand(sid2, 0, True, "Segunda aclaración antes de pasar al siguiente eje."))
    assert t3.decision == "NEXT_QUESTION"
    assert t3.current_question_index == 1
    assert len(dialog_2.eval_calls) == 3
    db2.close()


def test_v2_turn_provider_failure_rolls_back_without_inventing_scores(tmp_path) -> None:
    dialog = ProgrammableDialogFake()
    _, db, repo, uc, sid = _setup_session(tmp_path, dialog=dialog)

    dialog.fail_mode = "missing_criterion"
    with pytest.raises(AiResponseValidationError):
        uc.execute(SubmitV2TurnCommand(sid, 0, False, "Respuesta válida con más de cuatro palabras técnicas."))
    session_after_val = repo.get_session(sid)
    assert session_after_val is not None
    assert session_after_val.state == DefenseStateStatus.LISTENING_STUDENT
    assert repo.list_turns(sid) == []

    dialog.fail_mode = "exception"
    with pytest.raises(AiProviderUnavailableError):
        uc.execute(SubmitV2TurnCommand(sid, 0, False, "Respuesta válida con más de cuatro palabras técnicas."))
    session_after_err = repo.get_session(sid)
    assert session_after_err is not None
    assert session_after_err.state == DefenseStateStatus.LISTENING_STUDENT
    assert repo.list_turns(sid) == []

    # Recuperación exitosa cuando el proveedor responde.
    dialog.fail_mode = None
    ok = uc.execute(SubmitV2TurnCommand(sid, 0, False, "Respuesta válida con más de cuatro palabras técnicas."))
    assert ok.decision == "NEXT_QUESTION"
    assert ok.evaluated_turn.weighted_score > 0
    assert len(ok.evaluated_turn.criteria) == 4
    db.close()


def test_v2_turn_rejects_short_v1_or_mismatched_state(tmp_path) -> None:
    dialog = ProgrammableDialogFake()
    _, db_v1, _, uc_v1, sid_v1 = _setup_session(tmp_path / "v1", dialog=dialog, experience_version="v1")
    with pytest.raises(DefenseSessionNotFoundError):
        uc_v1.execute(SubmitV2TurnCommand(sid_v1, 0, False, "Respuesta en sesión V1 rechazada por V2."))
    db_v1.close()

    container, db, _, uc, sid = _setup_session(tmp_path / "v2", dialog=dialog, state=DefenseStateStatus.AURA_SPEAKING)
    events: list[object] = []
    container.event_bus.subscribe(DefenseTurnEvaluatedEvent, events.append)
    container.event_bus.subscribe(DefenseSessionCompletedEvent, events.append)

    with pytest.raises(TranscriptTooShortError):
        uc.execute(SubmitV2TurnCommand(sid, 0, False, "Muy corta"))
    with pytest.raises(InvalidDefenseStateTransitionError):
        uc.execute(SubmitV2TurnCommand(sid, 1, False, "Índice adelantado no corresponde a la pregunta actual."))
    with pytest.raises(InvalidDefenseStateTransitionError):
        uc.execute(SubmitV2TurnCommand(sid, 0, True, "Indicador de contrapregunta incorrecto para la inicial."))

    for idx, mode in [(0, InputMode.AUDIO), (1, InputMode.TEXT), (2, InputMode.AUDIO)]:
        out = uc.execute(
            SubmitV2TurnCommand(
                sid,
                idx,
                False,
                f"Respuesta académica sólida y fundamentada número {idx} del proyecto.",
                input_mode=mode,
            )
        )
    assert out.decision == "COMPLETED"
    assert out.state == DefenseStateStatus.COMPLETED
    assert out.overall_score is not None and out.final_summary is not None
    assert len(events) == 4
    db.close()
