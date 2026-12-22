"""Pruebas de integración HTTP, concurrencia, idempotencia, Alembic 0005 y regresión V1 (Fase 5.3C)."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import threading
import time
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.container import Container
from app.core.settings import Settings
from app.domain.ports.defense_ai_ports import TurnEvaluationInput, TurnEvaluationResult
from app.infrastructure.adapters.v2_defense_planner_adapter import HeuristicV2DefensePlannerAdapter
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FakeAiAnalyzer, FDC_125_LINES, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


class SlowRecoverableDialogFake(FakeDefenseDialogAdapter):
    """Doble de prueba para probar concurrencia lenta y fallos recuperables."""

    def __init__(self, *, weak_first_turn: bool = False, delay_s: float = 0.0) -> None:
        super().__init__(weak_first_turn=weak_first_turn)
        self.delay_s = delay_s
        self.fail_next = False
        self._lock = threading.Lock()

    def evaluate_turn(self, payload: TurnEvaluationInput) -> TurnEvaluationResult:
        if self.delay_s > 0:
            time.sleep(self.delay_s)
        with self._lock:
            if self.fail_next:
                self.fail_next = False
                raise RuntimeError("Error transitorio en evaluador IA")
        return super().evaluate_turn(payload)


def _make_v2_turns_env(
    tmp_path: Path,
    *,
    dialog: SlowRecoverableDialogFake | None = None,
    max_follow_ups: int = 1,
    db_name: str = "v2_turns.db",
):
    db_url = f"sqlite:///{(tmp_path / db_name).as_posix()}"
    settings = Settings(
        _env_file=None,
        DATABASE_URL=db_url,
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path / "storage",
        DEFENSE_MIN_WORDS=4,
        V2_MAX_FOLLOW_UPS_PER_QUESTION=max_follow_ups,
    )
    dialog_fake = dialog or SlowRecoverableDialogFake()
    stt_fake = FakeSttAdapter()
    container = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=dialog_fake,
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=stt_fake,
        v2_tts_adapter=FakeTtsAdapter(),
        v2_session_planner=HeuristicV2DefensePlannerAdapter(),
    )
    container.init_db()
    app = FastAPI()
    register_fdc_module(app, container=container)
    return TestClient(app), container, dialog_fake, stt_fake


def _seed_document_and_v2_session(client: TestClient) -> tuple[str, str]:
    upload = client.post(
        "/api/v1/fdc/upload",
        files={"file": ("proyecto_v2.pdf", build_pdf(FDC_125_LINES), "application/pdf")},
    )
    assert upload.status_code == 201
    doc_id = upload.json()["document_id"]
    sess = client.post(
        "/api/v2/aura/sessions",
        json={"document_id": doc_id, "jury_profile": "ESTANDAR_UTS", "idempotency_key": f"sess-{uuid4()}"},
    )
    assert sess.status_code == 201
    return doc_id, sess.json()["session_id"]


def test_v2_turns_full_3_question_flow_privacy_and_follow_up(tmp_path: Path) -> None:
    dialog = SlowRecoverableDialogFake(weak_first_turn=True)
    client, _, _, stt = _make_v2_turns_env(tmp_path, dialog=dialog, max_follow_ups=1)
    _, sid = _seed_document_and_v2_session(client)

    # Turno 1: pregunta 0 débil -> FOLLOW_UP sin invocar STT ni revelar preguntas futuras.
    r1 = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={
            "question_index": 0,
            "is_follow_up": False,
            "transcript_text": "El problema trata sobre optimizar las evaluaciones en la facultad.",
            "input_mode": "AUDIO",
            "idempotency_key": "turn-0-main",
        },
    )
    assert r1.status_code == 201
    b1 = r1.json()
    assert b1["decision"] == "FOLLOW_UP"
    assert b1["state"] == "AURA_SPEAKING"
    assert b1["active_question"]["is_follow_up"] is True
    assert b1["overall_score"] is None
    assert b1["final_summary"] is None
    assert "planned_questions" not in b1
    assert "evaluation_focus" not in b1["active_question"]
    assert len(b1["evaluated_turn"]["criteria"]) == 4

    # Reintento idempotente: HTTP 200 y sin llamada adicional a IA.
    r1_dup = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        headers={"Idempotency-Key": "turn-0-main"},
        json={
            "question_index": 0,
            "is_follow_up": False,
            "transcript_text": "El problema trata sobre optimizar las evaluaciones en la facultad.",
        },
    )
    assert r1_dup.status_code == 200
    assert r1_dup.json()["idempotent_reused"] is True
    assert len(dialog.eval_calls) == 1

    # Conflicto de idempotencia con texto distinto -> 409.
    r1_conflict = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={
            "question_index": 0,
            "is_follow_up": False,
            "transcript_text": "Texto alterado usando exactamente la misma clave idempotente.",
            "idempotency_key": "turn-0-main",
        },
    )
    assert r1_conflict.status_code == 409

    # El TTS de sesión puede locutar la contrapregunta activa autorizada.
    tts_follow = client.post(f"/api/v2/aura/sessions/{sid}/speech", json={"script_mode": "ACTIVE_QUESTION"})
    assert tts_follow.status_code == 200

    # Turno 2: respuesta a contrapregunta 0 -> NEXT_QUESTION a pregunta 1.
    r2 = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={
            "question_index": 0,
            "is_follow_up": True,
            "transcript_text": "Precisamente medimos un noventa y cuatro por ciento en treinta documentos.",
            "idempotency_key": "turn-0-fu",
        },
    )
    assert r2.status_code == 201
    assert r2.json()["decision"] == "NEXT_QUESTION"
    assert r2.json()["current_question_index"] == 1

    # Turno 3: pregunta 1 -> NEXT_QUESTION a pregunta 2.
    r3 = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={
            "question_index": 1,
            "is_follow_up": False,
            "transcript_text": "Aplicamos arquitectura limpia, puertos, adaptadores y pruebas automatizadas.",
            "idempotency_key": "turn-1-main",
        },
    )
    assert r3.status_code == 201
    assert r3.json()["current_question_index"] == 2

    # Turno 4: pregunta 2 -> COMPLETED con calificación final y 4 criterios UTS.
    r4 = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={
            "question_index": 2,
            "is_follow_up": False,
            "transcript_text": "Validamos con treinta proyectos reales obteniendo noventa y cuatro por ciento.",
            "idempotency_key": "turn-2-main",
        },
    )
    assert r4.status_code == 201
    b4 = r4.json()
    assert b4["decision"] == "COMPLETED"
    assert b4["state"] == "COMPLETED"
    assert b4["active_question"] is None
    assert b4["overall_score"] is not None
    assert set(b4["final_summary"]["criteria_averages"].keys()) == {
        "pertinencia",
        "coherencia",
        "fundamentacion",
        "metodologia",
    }
    assert len(dialog.eval_calls) == 4
    assert len(stt.calls) == 0

    # Sesiones finalizadas no aceptan turnos adicionales.
    r_after = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={"question_index": 2, "is_follow_up": False, "transcript_text": "Intento fuera de tiempo tras finalizar."},
    )
    assert r_after.status_code == 409


def test_v2_turns_concurrency_and_provider_recovery(tmp_path: Path) -> None:
    dialog = SlowRecoverableDialogFake(delay_s=0.12)
    client, _, _, _ = _make_v2_turns_env(tmp_path, dialog=dialog)
    _, sid = _seed_document_and_v2_session(client)

    def _send(key: str):
        return client.post(
            f"/api/v2/aura/sessions/{sid}/turns",
            json={
                "question_index": 0,
                "is_follow_up": False,
                "transcript_text": "Sustentamos el planteamiento con evidencia empírica verificada en UTS.",
                "idempotency_key": key,
            },
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_send, "concurrent-same-key")
        f2 = pool.submit(_send, "concurrent-same-key")
        res_a, res_b = f1.result(), f2.result()

    statuses = sorted([res_a.status_code, res_b.status_code])
    assert statuses == [200, 201]
    assert len(dialog.eval_calls) == 1

    # Fallo de proveedor en pregunta 1 -> 502, limpieza segura y reintento exitoso con misma clave.
    dialog.fail_next = True
    failed = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={
            "question_index": 1,
            "is_follow_up": False,
            "transcript_text": "Metodología iterativa con capas aisladas y validación incremental.",
            "idempotency_key": "retry-after-502",
        },
    )
    assert failed.status_code == 502
    recovered = client.post(
        f"/api/v2/aura/sessions/{sid}/turns",
        json={
            "question_index": 1,
            "is_follow_up": False,
            "transcript_text": "Metodología iterativa con capas aisladas y validación incremental.",
            "idempotency_key": "retry-after-502",
        },
    )
    assert recovered.status_code == 201
    assert recovered.json()["current_question_index"] == 2
