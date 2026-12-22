"""Pruebas de integración de resultados finales V2 y TTS de cierre (Fase 5.4A)."""
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.container import Container
from app.core.settings import Settings
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.ports.defense_ai_ports import TurnEvaluationInput, TurnEvaluationResult
from app.infrastructure.adapters.v2_defense_planner_adapter import HeuristicV2DefensePlannerAdapter
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FakeAiAnalyzer, FDC_125_LINES, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


class _PerTurnFeedbackDialog(FakeDefenseDialogAdapter):
    """Emite fortalezas y mejoras distintas por turno para validar consolidación multi-turno."""

    def evaluate_turn(self, payload: TurnEvaluationInput) -> TurnEvaluationResult:
        self.eval_calls.append(payload)
        q_idx = payload.question.index
        if q_idx == 0 and not payload.is_follow_up_turn:
            return TurnEvaluationResult(
                criterion_scores={
                    "pertinencia": (2.2, "Parcial."),
                    "coherencia": (2.5, "Básica."),
                    "fundamentacion": (2.0, "Faltan citas."),
                    "metodologia": (2.2, "Poco precisa."),
                },
                turn_feedback="Requiere mayor detalle en el problema.",
                strengths=["Identifica el contexto UTS."],
                improvements=["Cuantificar el impacto inicial."],
                ai_recommends_follow_up=True,
                follow_up_question="¿Qué métrica demuestra el impacto inicial?",
                transition_message="Avancemos.",
                model_used="fake-dialog-model",
                latency_ms=20,
            )
        tag = f"Q{q_idx}-{'FU' if payload.is_follow_up_turn else 'MAIN'}"
        return TurnEvaluationResult(
            criterion_scores={
                "pertinencia": (4.5, "Pertinente."),
                "coherencia": (4.3, "Coherente."),
                "fundamentacion": (4.2, "Bien fundamentada."),
                "metodologia": (4.4, "Clara."),
            },
            turn_feedback=f"Buena respuesta en {tag}.",
            strengths=[f"Fortaleza {tag}."],
            improvements=[f"Mejora {tag}."],
            ai_recommends_follow_up=False,
            follow_up_question=None,
            transition_message="Pasemos al siguiente eje.",
            model_used="fake-dialog-model",
            latency_ms=20,
        )


class _ToggleableTts(FakeTtsAdapter):
    def __init__(self) -> None:
        super().__init__()
        self.should_fail = False

    def synthesize(self, text: str):
        if self.should_fail:
            raise AiProviderUnavailableError("Proveedor TTS simulado caído")
        return super().synthesize(text)


def _make_env(tmp_path: Path):
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / 'results_v2.db').as_posix()}",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path / "storage",
        DEFENSE_MIN_WORDS=4,
        V2_MAX_FOLLOW_UPS_PER_QUESTION=1,
    )
    dialog = _PerTurnFeedbackDialog()
    v2_tts = _ToggleableTts()
    container = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=FakeDefenseDialogAdapter(),
        v2_dialog_adapter=dialog,
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
        v2_tts_adapter=v2_tts,
        v2_session_planner=HeuristicV2DefensePlannerAdapter(),
    )
    container.init_db()
    app = FastAPI()
    register_fdc_module(app, container=container)
    return TestClient(app), dialog, v2_tts


def _seed_doc_and_session(client: TestClient) -> tuple[str, str]:
    up = client.post("/api/v1/fdc/upload", files={"file": ("fdc.pdf", build_pdf(FDC_125_LINES), "application/pdf")})
    assert up.status_code == 201
    doc_id = up.json()["document_id"]
    sess = client.post("/api/v2/aura/sessions", json={"document_id": doc_id, "idempotency_key": f"s-{uuid4()}"})
    assert sess.status_code == 201
    return doc_id, sess.json()["session_id"]


def test_v2_results_consolidation_readonly_and_closing_tts(tmp_path: Path) -> None:
    client, dialog, v2_tts = _make_env(tmp_path)
    doc_id, sid = _seed_doc_and_session(client)

    # Mientras la sesión está activa: /results y /results/speech -> 409 DEFENSE_SESSION_NOT_COMPLETED.
    active_res = client.get(f"/api/v2/aura/sessions/{sid}/results")
    assert active_res.status_code == 409
    assert active_res.json()["code"] == "DEFENSE_SESSION_NOT_COMPLETED"
    active_tts = client.post(f"/api/v2/aura/sessions/{sid}/results/speech")
    assert active_tts.status_code == 409

    # Completar 3 preguntas con 1 contrapregunta en Q0 (4 turnos totales).
    steps = [
        (0, False, "El problema afecta a los comités evaluadores en general."),
        (0, True, "La métrica fue noventa y cuatro por ciento en treinta proyectos."),
        (1, False, "Usamos arquitectura limpia y pruebas automatizadas por capas."),
        (2, False, "Validamos la solución con treinta documentos piloto reales."),
    ]
    for idx, is_fu, text in steps:
        r = client.post(
            f"/api/v2/aura/sessions/{sid}/turns",
            json={"question_index": idx, "is_follow_up": is_fu, "transcript_text": text},
        )
        assert r.status_code == 201

    assert len(dialog.eval_calls) == 4

    # GET /sessions/{id} recupera la sesión finalizada sin iniciar nueva sustentación.
    recovered = client.get(f"/api/v2/aura/sessions/{sid}")
    assert recovered.status_code == 200
    assert recovered.json()["state"] == "COMPLETED"
    assert recovered.json()["active_question"] is None
    assert recovered.json()["completed_at"] is not None

    # GET /results consolida todos los turnos (no solo Q2).
    res1 = client.get(f"/api/v2/aura/sessions/{sid}/results")
    assert res1.status_code == 200
    assert res1.headers["cache-control"] == "no-store"
    body = res1.json()
    assert body["session_id"] == sid
    assert body["document_id"] == doc_id
    assert body["state"] == "COMPLETED"
    assert body["total_questions"] == 3
    assert body["total_turns_evaluated"] == 4
    assert body["verdict"] in ("APROBADO", "APROBADO_CON_OBSERVACIONES", "NO_APROBADO")
    assert {c["code"] for c in body["criteria"]} == {"pertinencia", "coherencia", "fundamentacion", "metodologia"}
    assert body["strengths"] == [
        "Identifica el contexto UTS.",
        "Fortaleza Q0-FU.",
        "Fortaleza Q1-MAIN.",
        "Fortaleza Q2-MAIN.",
    ]
    assert body["improvements"] == [
        "Cuantificar el impacto inicial.",
        "Mejora Q0-FU.",
        "Mejora Q1-MAIN.",
        "Mejora Q2-MAIN.",
    ]
    assert body["closing_message"]
    assert "pdf o word" not in body["closing_message"].casefold()
    assert "descarga el acta" not in body["closing_message"].casefold()
    assert "descarguen el acta" not in body["closing_message"].casefold()
    assert body["human_in_the_loop_notice"]

    # POST /results/speech locuta únicamente closing_message persistido (ignora texto arbitrario).
    tts_ok = client.post(
        f"/api/v2/aura/sessions/{sid}/results/speech",
        json={"text": "Texto malicioso del cliente que nunca debe locutarse."},
    )
    assert tts_ok.status_code == 200
    assert tts_ok.headers["x-tutoia-v2-script-id"] == "SESSION_CLOSING"
    assert tts_ok.headers["cache-control"] == "no-store"
    assert len(v2_tts.calls) == 1
    assert "malicioso" not in v2_tts.calls[0]

    # Repetir locución y reconsultar /results no altera puntajes ni vuelve a evaluar con IA.
    assert client.post(f"/api/v2/aura/sessions/{sid}/results/speech").status_code == 200
    res2 = client.get(f"/api/v2/aura/sessions/{sid}/results")
    assert res2.status_code == 200
    assert res2.json() == body
    assert len(dialog.eval_calls) == 4

    # Fallo del proveedor TTS en cierre -> 502 con sugerencia de respaldo en navegador.
    v2_tts.should_fail = True
    tts_fail = client.post(f"/api/v2/aura/sessions/{sid}/results/speech")
    assert tts_fail.status_code == 502
    assert tts_fail.headers.get("x-tutoia-speech-fallback") == "browser_speech_synthesis"

    # POST /speech (pregunta activa) sigue rechazando COMPLETED con 409.
    assert client.post(f"/api/v2/aura/sessions/{sid}/speech").status_code == 409


def test_v2_results_rejects_v1_and_nonexistent_sessions(tmp_path: Path) -> None:
    client, _, _ = _make_env(tmp_path)
    up = client.post("/api/v1/fdc/upload", files={"file": ("fdc.pdf", build_pdf(FDC_125_LINES), "application/pdf")})
    v1_sess = client.post(
        "/api/v1/defense/sessions",
        json={"fdc_document_id": up.json()["document_id"], "jury_profile": "ESTANDAR_UTS"},
    )
    assert v1_sess.status_code == 201
    v1_id = v1_sess.json()["session_id"]

    assert client.get(f"/api/v2/aura/sessions/{v1_id}/results").status_code == 404
    assert client.post(f"/api/v2/aura/sessions/{v1_id}/results/speech").status_code == 404
    assert client.get(f"/api/v2/aura/sessions/{uuid4()}/results").status_code == 404
    assert client.post(f"/api/v2/aura/sessions/{uuid4()}/results/speech").status_code == 404
