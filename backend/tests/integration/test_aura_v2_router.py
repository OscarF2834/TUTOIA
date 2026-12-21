"""Pruebas de integración HTTP para /api/v2/aura/speech y coexistencia con V0/V1."""
from pathlib import Path
import sys
import time
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.container import Container
from app.core.settings import Settings
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.ports.defense_ai_ports import SynthesizedAudio
from app.infrastructure.adapters.edge_tts_adapter import FallbackTtsAdapter
from app.infrastructure.adapters.v2_rate_limiter_adapter import SlidingWindowRateLimiter
from app.infrastructure.adapters.v2_tts_safety_adapters import TimedTtsAdapter
from app.main import app as legacy_and_modular_app
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FakeAiAnalyzer
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


def _build_v2_test_client(
    tmp_path: Path,
    v2_tts_adapter=None,
    v2_rate_limiter=None,
) -> tuple[TestClient, Container]:
    settings = Settings(
        DATABASE_URL="sqlite:///:memory:",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path,
    )
    container = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=FakeDefenseDialogAdapter(),
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
        v2_tts_adapter=v2_tts_adapter,
        v2_rate_limiter=v2_rate_limiter,
    )
    container.init_db()
    app = FastAPI()
    register_fdc_module(app, container=container)
    return TestClient(app), container


def test_v2_speech_endpoint_uses_edge_tts_salome_neural_by_default(
    tmp_path: Path,
    monkeypatch,
) -> None:
    captured: list[dict[str, str]] = []

    class _FakeEdgeCommunicate:
        def __init__(self, text: str, voice: str, rate: str = "+0%", pitch: str = "+0Hz") -> None:
            captured.append({"text": text, "voice": voice, "rate": rate, "pitch": pitch})

        async def stream(self):
            yield {"type": "audio", "data": b"ID3_EDGE_COLOMBIA_AUDIO"}

    monkeypatch.setitem(sys.modules, "edge_tts", SimpleNamespace(Communicate=_FakeEdgeCommunicate))
    client, container = _build_v2_test_client(tmp_path)
    try:
        welcome_resp = client.post("/api/v2/aura/speech", json={"script_id": "WELCOME_INTRO"})
        assert welcome_resp.status_code == 200
        assert welcome_resp.headers["content-type"] == "audio/mpeg"
        assert welcome_resp.headers["cache-control"] == "no-store"
        assert welcome_resp.headers["x-tutoia-tts-model"] == "edge-tts:es-CO-SalomeNeural"
        assert welcome_resp.headers["x-tutoia-v2-script-id"] == "WELCOME_INTRO"
        assert welcome_resp.content == b"ID3_EDGE_COLOMBIA_AUDIO"
        assert captured[0]["voice"] == "es-CO-SalomeNeural"
        assert captured[0]["rate"] == "+5%"
        assert captured[0]["pitch"] == "+0Hz"
        assert "Tutoía" in captured[0]["text"]
        assert "Aura" in captured[0]["text"]

        meta_resp = client.post(
            "/api/v2/aura/speech",
            json={
                "script_id": "ANALYSIS_COMPLETED_WITH_METADATA",
                "params": {
                    "project_title": "Evaluador conversacional UTS",
                    "student_names": "Laura Gómez y Andrés Ruiz",
                },
            },
        )
        assert meta_resp.status_code == 200
        assert "u te ese" in captured[1]["text"]
        assert "Laura Gómez y Andrés Ruiz" in captured[1]["text"]
    finally:
        if isinstance(container.v2_tts_adapter, FallbackTtsAdapter):
            if isinstance(container.v2_tts_adapter._primary, TimedTtsAdapter):
                container.v2_tts_adapter._primary.close()


def test_v2_speech_endpoint_rejects_arbitrary_text_and_invalid_requests(tmp_path: Path) -> None:
    client, _ = _build_v2_test_client(tmp_path, v2_tts_adapter=FakeTtsAdapter())

    arbitrary_body = client.post(
        "/api/v2/aura/speech",
        json={"script_id": "WELCOME_INTRO", "text": "Intento inyectar texto arbitrario"},
    )
    assert arbitrary_body.status_code == 422

    unknown_script = client.post("/api/v2/aura/speech", json={"script_id": "CUSTOM_FREE_PROMPT"})
    assert unknown_script.status_code == 422
    assert unknown_script.json()["code"] == "V2_UNSUPPORTED_SCRIPT"

    bad_params = client.post(
        "/api/v2/aura/speech",
        json={
            "script_id": "ANALYSIS_COMPLETED_WITH_METADATA",
            "params": {"project_title": "https://sitio-no-autorizado.com"},
        },
    )
    assert bad_params.status_code == 422
    assert bad_params.json()["code"] == "V2_INVALID_SCRIPT_PARAMS"

    oversized_param = client.post(
        "/api/v2/aura/speech",
        json={
            "script_id": "ANALYSIS_COMPLETED_WITH_METADATA",
            "params": {"project_title": "X" * 250},
        },
    )
    assert oversized_param.status_code == 422


def test_v2_speech_endpoint_handles_fallback_provider_errors_timeouts_and_rate_limit(
    tmp_path: Path,
) -> None:
    class _BrokenEdge:
        def synthesize(self, _text: str) -> SynthesizedAudio:
            raise AiProviderUnavailableError("Connection error to Edge TTS")

    class _FreeSecondary:
        def synthesize(self, _text: str) -> SynthesizedAudio:
            return SynthesizedAudio(b"RIFF_FALLBACK", "audio/wav", "fallback-tts")

    fallback_client, _ = _build_v2_test_client(
        tmp_path,
        v2_tts_adapter=FallbackTtsAdapter(_BrokenEdge(), _FreeSecondary(), "edge", "fallback"),
    )
    fb_resp = fallback_client.post("/api/v2/aura/speech", json={"script_id": "WELCOME_INTRO"})
    assert fb_resp.status_code == 200
    assert fb_resp.headers["x-tutoia-tts-model"] == "fallback-tts"
    assert fb_resp.headers["x-tutoia-tts-fallback-reason"] == "network"

    error_client, _ = _build_v2_test_client(
        tmp_path,
        v2_tts_adapter=FallbackTtsAdapter(_BrokenEdge(), None, "edge", "none"),
    )
    err_resp = error_client.post("/api/v2/aura/speech", json={"script_id": "WELCOME_INTRO"})
    assert err_resp.status_code == 502
    assert err_resp.json()["code"] == "AI_PROVIDER_UNAVAILABLE"
    assert err_resp.headers["x-tutoia-speech-fallback"] == "browser_speech_synthesis"

    class _SlowProvider:
        def synthesize(self, _text: str) -> SynthesizedAudio:
            time.sleep(0.3)
            return SynthesizedAudio(b"SLOW", "audio/mpeg", "edge-tts:es-CO-SalomeNeural")

    timed_adapter = TimedTtsAdapter(_SlowProvider(), timeout_seconds=0.05, max_concurrency=2)
    try:
        timeout_client, _ = _build_v2_test_client(tmp_path, v2_tts_adapter=timed_adapter)
        to_resp = timeout_client.post("/api/v2/aura/speech", json={"script_id": "WELCOME_INTRO"})
        assert to_resp.status_code == 504
        assert to_resp.json()["code"] == "V2_SPEECH_TIMEOUT"
        assert to_resp.json()["context"]["client_fallback"] == "browser_speech_synthesis"
        assert to_resp.headers["x-tutoia-speech-fallback"] == "browser_speech_synthesis"
    finally:
        timed_adapter.close()

    strict_limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60.0)
    rl_client, _ = _build_v2_test_client(
        tmp_path,
        v2_tts_adapter=FakeTtsAdapter(),
        v2_rate_limiter=strict_limiter,
    )
    assert rl_client.post("/api/v2/aura/speech", json={"script_id": "WELCOME_INTRO"}).status_code == 200
    assert rl_client.post("/api/v2/aura/speech", json={"script_id": "REQUEST_FDC_125"}).status_code == 200
    blocked = rl_client.post("/api/v2/aura/speech", json={"script_id": "ANALYSIS_STARTED"})
    assert blocked.status_code == 429
    assert blocked.json()["code"] == "V2_SPEECH_RATE_LIMIT_EXCEEDED"
    assert int(blocked.headers["retry-after"]) >= 1


def test_main_app_preserves_v0_and_v1_contracts_alongside_v2_route(
    tmp_path: Path,
    monkeypatch,
) -> None:
    paths = set(legacy_and_modular_app.openapi()["paths"].keys())
    assert "/api/health" in paths
    assert "/api/sesiones" in paths
    assert "/api/rubrica" in paths
    assert "/api/v1/fdc/upload" in paths
    assert "/api/v1/defense/sessions" in paths
    assert "/api/v1/defense/sessions/{session_id}/tts" in paths
    assert "/api/v1/validation/history" in paths
    assert "/api/v2/aura/speech" in paths

    monkeypatch.setattr("app.main.settings.SESIONES_DIR", tmp_path)
    monkeypatch.setattr("app.config.settings.LLM_MODE", "mock")
    v0_client = TestClient(legacy_and_modular_app)
    assert v0_client.get("/api/health").status_code == 200
    rubrica_resp = v0_client.get("/api/rubrica")
    assert rubrica_resp.status_code == 200
    assert len(rubrica_resp.json()["criterios"]) == 4

    v0_create = v0_client.post(
        "/api/sesiones",
        json={
            "estudiante": "Ana María Sofán Ruiz",
            "tema": "Plataforma inteligente de sustentaciones UTS",
            "resumen": (
                "Proyecto de desarrollo tecnológico para automatizar el diagnóstico documental "
                "y apoyar la retroalimentación académica en sustentaciones de grado en las UTS."
            ),
            "enfoque": "Ingeniería de Sistemas",
            "total_preguntas": 3,
        },
    )
    assert v0_create.status_code == 201
    v0_sid = v0_create.json()["sesion_id"]
    v0_start = v0_client.post(f"/api/sesiones/{v0_sid}/iniciar")
    assert v0_start.status_code == 200
    assert v0_start.json()["turno"]["tipo"] == "principal"
