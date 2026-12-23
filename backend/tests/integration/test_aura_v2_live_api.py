"""Pruebas de integración y adaptador para AURA Live experimental (Fase 5.5C)."""
import asyncio
import base64
import logging
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.container import Container
from app.core.settings import Settings
from app.domain.ports.aura_v2_live_port import AuraV2LiveConnectConfig
from app.domain.strategies.aura_v2_live_policy import build_aura_live_system_instruction
from app.infrastructure.adapters.gemini_v2_live_adapter import (
    GeminiV2LiveGatewayAdapter,
    GeminiV2LiveSession,
    MockV2LiveGatewayAdapter,
    _is_empty_leading_pcm,
)
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FakeAiAnalyzer
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


def _build_live_test_app(
    tmp_path: Path,
    *,
    live_enabled: bool = False,
    use_mock: bool = False,
    secret_key: str = "super-secret-live-key",
    gateway=None,
) -> tuple[FastAPI, TestClient]:
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / 'live_lab.db').as_posix()}",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY=secret_key,
        FDC_STORAGE_DIR=tmp_path,
        V2_LIVE_ENABLED=live_enabled,
        V2_LIVE_USE_MOCK=use_mock,
        V2_LIVE_MODEL="gemini-live-1",
        V2_LIVE_FALLBACK_MODELS="gemini-4-live",
        V2_LIVE_VOICE="Aoede",
        V2_LIVE_LANGUAGE="es-CO",
    )
    container = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=FakeDefenseDialogAdapter(),
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
        v2_tts_adapter=FakeTtsAdapter(),
        v2_live_gateway=gateway,
    )
    app = FastAPI()
    register_fdc_module(app, container=container)
    return app, TestClient(app)


def test_v2_live_disabled_by_default_and_never_exposes_credentials(tmp_path: Path) -> None:
    default_settings = Settings(_env_file=None)
    assert default_settings.V2_LIVE_ENABLED is False

    _, client = _build_live_test_app(tmp_path, live_enabled=False, secret_key="secret-xyz-123")
    status_resp = client.get("/api/v2/aura/live/status")
    assert status_resp.status_code == 200
    body = status_resp.json()
    assert body["enabled"] is False
    assert body["model"] == "gemini-live-1"
    assert body["voice"] == "Aoede"
    assert body["api_key_configured"] is True
    assert "secret-xyz-123" not in status_resp.text

    with client.websocket_connect("/api/v2/aura/live/ws") as ws:
        err = ws.receive_json()
        assert err["type"] == "error"
        assert err["code"] == "V2_LIVE_DISABLED"


def test_v2_live_bidirectional_streaming_barge_in_and_metrics(tmp_path: Path, caplog) -> None:
    _, client = _build_live_test_app(
        tmp_path,
        live_enabled=True,
        use_mock=True,
        gateway=MockV2LiveGatewayAdapter(),
    )
    status_resp = client.get("/api/v2/aura/live/status")
    assert status_resp.status_code == 200
    assert status_resp.json()["enabled"] is True

    with caplog.at_level(logging.INFO, logger="tutoia.v2.live.bridge"):
        with client.websocket_connect("/api/v2/aura/live/ws") as ws:
            ws.send_json(
                {
                    "type": "start",
                    "project_title": "Monitoreo IoT ficticio",
                    "context_summary": "Nodos ESP32 y tablero web.",
                }
            )
            ready = ws.receive_json()
            assert ready["type"] == "ready"
            assert ready["model_used"] == "mock:gemini-live-1"
            assert ready["voice_used"] == "Aoede"
            assert ready["metrics"]["connection_ms"] is not None

            # Enviar turno de texto para recibir audio progresivo y transcripciones.
            ws.send_json({"type": "text_turn", "text": "Hola AURA, quiero practicar mi explicación."})
            received_types: list[str] = []
            audio_chunks = 0
            latest_metrics = {}
            for _ in range(15):
                msg = ws.receive_json()
                received_types.append(msg["type"])
                if msg["type"] == "audio_chunk":
                    audio_chunks += 1
                    decoded = base64.b64decode(msg["data"])
                    assert len(decoded) > 0
                    if audio_chunks == 1:
                        ws.send_json({"type": "playback_started", "latency_ms": 145})
                if "metrics" in msg:
                    latest_metrics = msg["metrics"]
                if msg["type"] == "turn_complete":
                    break

            assert "input_transcript" in received_types
            assert "output_transcript" in received_types
            assert audio_chunks >= 1
            assert "turn_complete" in received_types
            assert latest_metrics["first_audio_received_ms"] is not None
            assert latest_metrics["usage"]["total_tokens"] > 0

            # Probar interrupción (barge-in) mientras AURA inicia otro turno.
            ws.send_json({"type": "text_turn", "text": "Explícame el segundo eje."})
            ws.send_json({"type": "interrupt"})
            barge_events: list[str] = []
            for _ in range(10):
                msg = ws.receive_json()
                barge_events.append(msg["type"])
                if msg["type"] in ("interrupted", "metrics") and msg.get("metrics", {}).get("interruptions_count", 0) >= 1:
                    latest_metrics = msg["metrics"]
                    break
            assert latest_metrics["interruptions_count"] >= 1

            ws.send_json({"type": "stop"})

    assert any("AURA Live conectada" in r.message for r in caplog.records)
    assert any("AURA Live finalizada" in r.message for r in caplog.records)
    assert not any("super-secret" in r.message for r in caplog.records)


def test_gemini_live_config_persona_and_zero_pcm_filter() -> None:
    instruction = build_aura_live_system_instruction(
        project_title="Sistema ficticio UTS",
        context_summary="Validación experimental.",
        language="es-CO",
    )
    assert "profesora universitaria colombiana" in instruction
    assert "NO asignes notas numéricas" in instruction
    assert "Sistema ficticio UTS" in instruction

    cfg = AuraV2LiveConnectConfig(
        model="gemini-live-1",
        fallback_models=("gemini-4-live",),
        voice="Fola",
        language="es-CO",
        thinking_level="minimal",
        system_instruction=instruction,
    )
    sdk_cfg = GeminiV2LiveGatewayAdapter.build_live_connect_config(cfg)
    dumped = sdk_cfg.model_dump(exclude_none=True)
    assert dumped["thinking_config"]["thinking_level"] == "MINIMAL"
    assert dumped["speech_config"]["voice_config"]["prebuilt_voice_config"]["voice_name"] == "Fola"

    assert _is_empty_leading_pcm(b"") is True
    assert _is_empty_leading_pcm(b"\x00\x00\x00\x00") is True
    assert _is_empty_leading_pcm(b"\x01\x00\x02\x00") is False


def test_gemini_live_session_filters_leading_zeros_and_emits_events() -> None:
    async def _run():
        class _FakeSdkSession:
            def __init__(self) -> None:
                self._turn = 0

            async def send_realtime_input(self, **_kwargs) -> None:
                return None

            async def receive(self):
                if self._turn > 0:
                    return
                self._turn += 1
                yield SimpleNamespace(
                    usage_metadata=SimpleNamespace(
                        prompt_token_count=40,
                        response_token_count=20,
                        total_token_count=60,
                        cached_content_token_count=0,
                        thoughts_token_count=0,
                    ),
                    go_away=None,
                    server_content=SimpleNamespace(
                        interrupted=False,
                        interim_input_transcription=None,
                        input_transcription=SimpleNamespace(text="Hola AURA"),
                        output_transcription=SimpleNamespace(text="Hola, ¿cómo vas con tu proyecto?"),
                        model_turn=SimpleNamespace(
                            parts=[
                                SimpleNamespace(inline_data=SimpleNamespace(data=b"\x00\x00\x00\x00")),
                                SimpleNamespace(inline_data=SimpleNamespace(data=b"\x10\x20\x30\x40\x50\x60")),
                            ]
                        ),
                        turn_complete=True,
                        generation_complete=True,
                        interaction_status="IDLE",
                    ),
                )

            async def close(self) -> None:
                return None

        session = GeminiV2LiveSession(_FakeSdkSession(), model_used="gemini-live-1")
        events = [evt async for evt in session.receive_events()]
        types_seen = [e.type for e in events]
        assert "usage" in types_seen
        assert "input_transcript" in types_seen
        assert "output_transcript" in types_seen
        audio_evts = [e for e in events if e.type == "audio"]
        assert len(audio_evts) == 1
        assert audio_evts[0].audio_bytes == b"\x10\x20\x30\x40\x50\x60"
        assert "turn_complete" in types_seen

    asyncio.run(_run())


def test_gemini_live_interrupt_does_not_inject_artificial_text_and_deduplicates() -> None:
    from app.application.use_cases.aura_v2_live_bridge import AuraV2LiveBridge

    async def _run():
        injected: list[object] = []

        class _NoInjectSdk:
            async def send_client_content(self, **kwargs) -> None:
                injected.append(kwargs)

            async def close(self) -> None:
                return None

        session = GeminiV2LiveSession(_NoInjectSdk(), model_used="gemini-live-1")
        session._first_audio_seen = True
        await session.interrupt()
        assert injected == []
        assert session._first_audio_seen is False

    asyncio.run(_run())

    bridge = AuraV2LiveBridge(
        gateway=MockV2LiveGatewayAdapter(),
        config=AuraV2LiveConnectConfig(model="gemini-live-1", voice="Fola"),
    )
    assert bridge._record_interruption("client") is True
    assert bridge._record_interruption("provider") is False
    assert bridge.metrics.interruptions_count == 1
