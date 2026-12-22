"""Pruebas de estabilización Fase 5.3C.1: TTL, heartbeat, token, bloqueo heurístico e idempotencia."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import threading
import time
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.application.dto.aura_v2_turn_dtos import SubmitV2TurnCommand
from app.application.use_cases.submit_v2_defense_turn import SubmitV2DefenseTurnUseCase
from app.core.container import Container
from app.core.settings import Settings
from app.domain.entities.defense_enums import DefenseStateStatus, InputMode
from app.domain.exceptions.defense_exceptions import InvalidDefenseStateTransitionError
from app.domain.ports.defense_ai_ports import TurnEvaluationInput, TurnEvaluationResult
from app.infrastructure.adapters.fallback_defense_dialog_adapter import FallbackDefenseDialogAdapter
from app.infrastructure.adapters.gemini_defense_dialog_adapter import GeminiDefenseDialogAdapter
from app.infrastructure.adapters.heuristic_defense_dialog_adapter import HeuristicDefenseDialogAdapter
from app.infrastructure.adapters.v2_defense_planner_adapter import HeuristicV2DefensePlannerAdapter
from app.infrastructure.db.models.defense_session_model import DefenseSessionModel
from app.infrastructure.db.repositories.sqlalchemy_defense_repository import SqlAlchemyDefenseRepository
from app.infrastructure.db.repositories.sqlalchemy_fdc_repositories import (
    SqlAlchemyFdcAnalysisRepository,
    SqlAlchemyFdcDocumentRepository,
    SqlAlchemyProjectRepository,
    SqlAlchemyUnitOfWork,
)
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FakeAiAnalyzer, FDC_125_LINES, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


class _FailingPrimaryDialog(FakeDefenseDialogAdapter):
    def evaluate_turn(self, payload: TurnEvaluationInput) -> TurnEvaluationResult:
        raise RuntimeError("Gemini simulado caído")


class _ConfigurableDelayDialog(FakeDefenseDialogAdapter):
    def __init__(self, *, weak_first_turn: bool = False, always_weak: bool = False, delay_s: float = 0.0) -> None:
        super().__init__(weak_first_turn=weak_first_turn)
        self.always_weak = always_weak
        self.delay_s = delay_s
        self.entered = threading.Event()
        self.fail_on_call: int | None = None
        self._lock = threading.Lock()
        self._call_count = 0

    def evaluate_turn(self, payload: TurnEvaluationInput) -> TurnEvaluationResult:
        with self._lock:
            self._call_count += 1
            call_no = self._call_count
        self.entered.set()
        if self.delay_s > 0:
            time.sleep(self.delay_s)
        if self.fail_on_call == call_no:
            raise RuntimeError("Fallo tardío simulado")
        if self.always_weak:
            self.eval_calls.append(payload)
            return TurnEvaluationResult(
                criterion_scores={c: (2.2, "Falta detalle.") for c in ("pertinencia", "coherencia", "fundamentacion", "metodologia")},
                turn_feedback="Requiere mayor precisión.",
                strengths=["Base general."],
                improvements=["Concretar métricas."],
                ai_recommends_follow_up=True,
                follow_up_question=f"¿Puedes precisar la evidencia #{call_no}?",
                transition_message="Sigamos.",
                model_used="fake-dialog-model",
                latency_ms=10,
            )
        return super().evaluate_turn(payload)


def _make_env(tmp_path: Path, *, dialog=None, v2_dialog=None, ttl_s: float = 45.0, max_follow_ups: int = 1):
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / 'stab.db').as_posix()}",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path / "storage",
        DEFENSE_MIN_WORDS=4,
        V2_MAX_FOLLOW_UPS_PER_QUESTION=max_follow_ups,
        V2_TURN_EVALUATION_TTL_SECONDS=ttl_s,
    )
    container = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=dialog or FakeDefenseDialogAdapter(),
        v2_dialog_adapter=v2_dialog,
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
        v2_tts_adapter=FakeTtsAdapter(),
        v2_session_planner=HeuristicV2DefensePlannerAdapter(),
    )
    container.init_db()
    app = FastAPI()
    register_fdc_module(app, container=container)
    return TestClient(app), container


def _seed_v2(client: TestClient) -> tuple[str, str]:
    up = client.post("/api/v1/fdc/upload", files={"file": ("fdc.pdf", build_pdf(FDC_125_LINES), "application/pdf")})
    assert up.status_code == 201
    doc_id = up.json()["document_id"]
    sess = client.post("/api/v2/aura/sessions", json={"document_id": doc_id, "idempotency_key": f"s-{uuid4()}"})
    assert sess.status_code == 201
    return doc_id, sess.json()["session_id"]


def test_stale_evaluating_lock_recovered_and_heartbeat_prevents_takeover(tmp_path: Path) -> None:
    dialog = _ConfigurableDelayDialog(delay_s=0.35)
    client, container = _make_env(tmp_path / "hb", v2_dialog=dialog, ttl_s=0.12)
    _, sid = _seed_v2(client)

    # Caso A: sesión abandonada en EVALUATING_TURN con heartbeat caducado (o None) se recupera.
    with container.session_factory() as db:
        model = db.get(DefenseSessionModel, UUID(sid))
        model.state = DefenseStateStatus.EVALUATING_TURN.value
        model.evaluating_lock_token = "dead-worker-token"
        model.evaluating_lock_heartbeat_at = datetime.now(timezone.utc) - timedelta(seconds=10)
        model.evaluating_previous_state = DefenseStateStatus.LISTENING_STUDENT.value
        db.commit()

    def _send(key: str):
        return client.post(
            f"/api/v2/aura/sessions/{sid}/turns",
            json={"question_index": 0, "is_follow_up": False, "transcript_text": "Respuesta sustentada tras recuperación con heartbeat activo.", "idempotency_key": key},
        )

    # Caso B: dos solicitudes concurrentes con evaluación de 0.35s > TTL 0.12s -> heartbeat protege la reserva.
    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_send, "hb-same")
        assert dialog.entered.wait(timeout=2.0)
        f2 = pool.submit(_send, "hb-same")
        r1, r2 = f1.result(), f2.result()

    assert sorted([r1.status_code, r2.status_code]) == [200, 201]
    assert len(dialog.eval_calls) == 1


def test_expired_worker_cannot_persist_late_or_release_active_owner(tmp_path: Path) -> None:
    slow_a = _ConfigurableDelayDialog(delay_s=0.32)
    fast_b = _ConfigurableDelayDialog(delay_s=0.02)
    _, container = _make_env(tmp_path / "expired", ttl_s=0.08)
    app = FastAPI()
    register_fdc_module(app, container=container)
    _, sid = _seed_v2(TestClient(app))

    def _run_worker(dialog_port, key: str, heartbeat_enabled: bool):
        with container.session_factory() as db:
            uc = SubmitV2DefenseTurnUseCase(
                project_repo=SqlAlchemyProjectRepository(db),
                document_repo=SqlAlchemyFdcDocumentRepository(db),
                analysis_repo=SqlAlchemyFdcAnalysisRepository(db),
                defense_repo=SqlAlchemyDefenseRepository(db),
                rubric_provider=container.rubric_provider,
                dialog_port=dialog_port,
                uow=SqlAlchemyUnitOfWork(db),
                event_bus=container.event_bus,
                min_words=4,
                turn_evaluation_ttl_seconds=0.08,
                heartbeat_fn=None if not heartbeat_enabled else None,
            )
            return uc.execute(SubmitV2TurnCommand(UUID(sid), 0, False, "Respuesta con evaluación lenta sin heartbeat.", InputMode.AUDIO, key))

    results: dict[str, object] = {}

    def _worker_a():
        try:
            results["a"] = _run_worker(slow_a, "worker-a", heartbeat_enabled=False)
        except Exception as exc:
            results["a"] = exc

    t_a = threading.Thread(target=_worker_a)
    t_a.start()
    assert slow_a.entered.wait(timeout=2.0)
    time.sleep(0.14)
    # Worker B reclama la reserva caducada y persiste su turno.
    res_b = _run_worker(fast_b, "worker-b", heartbeat_enabled=False)
    t_a.join(timeout=3.0)

    assert res_b.decision == "NEXT_QUESTION"
    assert isinstance(results["a"], InvalidDefenseStateTransitionError)
    with container.session_factory() as db:
        turns = SqlAlchemyDefenseRepository(db).list_turns(UUID(sid))
        assert len(turns) == 1
        assert turns[0].idempotency_key == "worker-b"


def test_v2_blocks_heuristic_fallback_while_v1_preserves_it(tmp_path: Path) -> None:
    # A) Cableado por defecto: V1 usa FallbackDefenseDialogAdapter, V2 usa GeminiDefenseDialogAdapter puro.
    default_container = Container(
        settings=Settings(_env_file=None, DATABASE_URL=f"sqlite:///{(tmp_path / 'def.db').as_posix()}", GEMINI_API_KEY=""),
    )
    assert isinstance(default_container.dialog_adapter, FallbackDefenseDialogAdapter)
    assert isinstance(default_container.v2_dialog_adapter, GeminiDefenseDialogAdapter)
    assert not isinstance(default_container.v2_dialog_adapter, FallbackDefenseDialogAdapter)

    # B) Inyectando fallback heurístico en ambos: V1 funciona; V2 rechaza 502 sin persistir puntajes.
    v1_fallback = FallbackDefenseDialogAdapter(primary=_FailingPrimaryDialog(), secondary=HeuristicDefenseDialogAdapter())
    v2_fallback = FallbackDefenseDialogAdapter(primary=_FailingPrimaryDialog(), secondary=HeuristicDefenseDialogAdapter())
    client, container = _make_env(tmp_path / "fb", dialog=v1_fallback, v2_dialog=v2_fallback)
    doc_id, v2_sid = _seed_v2(client)

    v2_resp = client.post(
        f"/api/v2/aura/sessions/{v2_sid}/turns",
        json={"question_index": 0, "is_follow_up": False, "transcript_text": "Respuesta válida pero Gemini falla en V2."},
    )
    assert v2_resp.status_code == 502
    with container.session_factory() as db:
        repo = SqlAlchemyDefenseRepository(db)
        assert repo.list_turns(UUID(v2_sid)) == []
        assert repo.get_session(UUID(v2_sid)).state == DefenseStateStatus.AURA_SPEAKING

    v1_sess = client.post("/api/v1/defense/sessions", json={"fdc_document_id": doc_id, "jury_profile": "ESTANDAR_UTS"})
    assert v1_sess.status_code == 201
    v1_sid = v1_sess.json()["session_id"]
    assert client.post(f"/api/v1/defense/sessions/{v1_sid}/tts").status_code == 200
    v1_turn = client.post(
        f"/api/v1/defense/sessions/{v1_sid}/turns/text",
        json={"text": "Respuesta válida con respaldo heurístico conservado en V1."},
    )
    assert v1_turn.status_code == 200
    assert v1_turn.json()["evaluated_turn"]["weighted_score"] > 0


def test_atomic_identity_and_consistent_late_idempotent_retry(tmp_path: Path) -> None:
    dialog = _ConfigurableDelayDialog(always_weak=True)
    client, _ = _make_env(tmp_path / "idem", v2_dialog=dialog, max_follow_ups=2)
    _, sid = _seed_v2(client)

    # Cabecera vs cuerpo distintos -> 409.
    mismatch = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        headers={"Idempotency-Key": "hdr-key"},
        json={"question_index": 0, "is_follow_up": False, "transcript_text": "Respuesta académica válida.", "idempotency_key": "body-key"},
    )
    assert mismatch.status_code == 409

    # Turno 1 (Q0 main -> FOLLOW_UP).
    t1 = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={"question_index": 0, "is_follow_up": False, "transcript_text": "Primera respuesta débil sobre el problema.", "input_mode": "AUDIO", "idempotency_key": "q0-main"},
    )
    assert t1.status_code == 201 and t1.json()["decision"] == "FOLLOW_UP"

    # Segundo intento Q0 main con otra clave -> 409.
    dup_main = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={"question_index": 0, "is_follow_up": False, "transcript_text": "Otra respuesta intentando duplicar Q0 main.", "idempotency_key": "q0-main-2"},
    )
    assert dup_main.status_code == 409

    # Misma clave con distinto input_mode -> 409.
    mode_conflict = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={"question_index": 0, "is_follow_up": False, "transcript_text": "Primera respuesta débil sobre el problema.", "input_mode": "TEXT", "idempotency_key": "q0-main"},
    )
    assert mode_conflict.status_code == 409

    # Avanzar hasta COMPLETED en las 3 preguntas.
    client.post(f"/api/v2/aura/sessions/{sid}/turns", json={"question_index": 0, "is_follow_up": True, "transcript_text": "Aclaración uno para pregunta cero.", "idempotency_key": "q0-fu1"})
    client.post(f"/api/v2/aura/sessions/{sid}/turns", json={"question_index": 0, "is_follow_up": True, "transcript_text": "Aclaración dos para pregunta cero.", "idempotency_key": "q0-fu2"})
    dialog.always_weak = False
    client.post(f"/api/v2/aura/sessions/{sid}/turns", json={"question_index": 1, "is_follow_up": False, "transcript_text": "Metodología iterativa sólida y documentada.", "idempotency_key": "q1-main"})
    done = client.post(f"/api/v2/aura/sessions/{sid}/turns", json={"question_index": 2, "is_follow_up": False, "transcript_text": "Resultados validados con treinta proyectos piloto.", "idempotency_key": "q2-main"})
    assert done.status_code == 201 and done.json()["decision"] == "COMPLETED"

    # Reintento tardío de q0-main tras COMPLETED debe reconstruir su decisión original FOLLOW_UP.
    late = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={"question_index": 0, "is_follow_up": False, "transcript_text": "Primera respuesta débil sobre el problema.", "input_mode": "AUDIO", "idempotency_key": "q0-main"},
    )
    assert late.status_code == 200
    body = late.json()
    assert body["idempotent_reused"] is True
    assert body["decision"] == "FOLLOW_UP"
    assert body["state"] == "AURA_SPEAKING"
    assert body["current_question_index"] == 0
    assert body["active_question"]["is_follow_up"] is True
    assert body["overall_score"] is None
    assert body["final_summary"] is None
