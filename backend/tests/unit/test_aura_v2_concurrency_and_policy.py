"""Pruebas específicas de cancelación asíncrona, saturación, ciclo lifespan y política costo cero V2."""
import asyncio
from pathlib import Path
import sys
import threading
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.core.container import Container
from app.core.settings import Settings
from app.core.v2_container_wiring import build_v2_tts_adapter, close_v2_tts_resources
from app.domain.exceptions.aura_v2_exceptions import V2SpeechTimeoutError
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.ports.defense_ai_ports import SynthesizedAudio
from app.infrastructure.adapters.edge_tts_adapter import EdgeTtsAdapter, FallbackTtsAdapter
from app.infrastructure.adapters.v2_rate_limiter_adapter import (
    QuotaGuardedTtsAdapter,
    SlidingWindowRateLimiter,
)
from app.infrastructure.adapters.v2_tts_safety_adapters import TimedTtsAdapter
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FakeAiAnalyzer
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


def test_async_edge_tts_cancellation_closes_stream_frees_slot_and_recovers(monkeypatch) -> None:
    events: list[str] = []
    should_hang = [True]

    class _CancelableStream:
        def __aiter__(self):
            return self

        async def __anext__(self):
            if should_hang[0]:
                try:
                    await asyncio.sleep(30.0)
                except asyncio.CancelledError:
                    events.append("cancelled")
                    raise
            if "yielded_ok" not in events:
                events.append("yielded_ok")
                return {"type": "audio", "data": b"ID3_RECOVERED"}
            raise StopAsyncIteration

        async def aclose(self) -> None:
            events.append("aclose")

    class _FakeCommunicate:
        def __init__(
            self,
            text: str,
            voice: str,
            rate: str = "+0%",
            pitch: str = "+0Hz",
            connect_timeout: int = 10,
            receive_timeout: int = 60,
        ) -> None:
            events.append(f"timeouts:{connect_timeout}:{receive_timeout}")

        def stream(self):
            return _CancelableStream()

    monkeypatch.setitem(sys.modules, "edge_tts", SimpleNamespace(Communicate=_FakeCommunicate))
    edge = EdgeTtsAdapter(connect_timeout=4, receive_timeout=8, max_audio_bytes=1024)
    timed = TimedTtsAdapter(edge, timeout_seconds=0.06, max_concurrency=1)
    threads_before = threading.active_count()
    try:
        with pytest.raises(V2SpeechTimeoutError):
            timed.synthesize("Hola estudiante.")

        assert "timeouts:4:8" in events
        assert "cancelled" in events
        assert "aclose" in events
        assert timed.in_flight_count == 0
        assert threading.active_count() <= threads_before

        should_hang[0] = False
        recovered = timed.synthesize("Recuperación inmediata tras bloqueo.")
        assert recovered.audio_bytes == b"ID3_RECOVERED"
        assert timed.in_flight_count == 0
    finally:
        timed.close()


def test_edge_tts_aborts_mid_stream_when_max_audio_bytes_exceeded(monkeypatch) -> None:
    closed_flag = [False]

    class _FloodStream:
        def __init__(self) -> None:
            self._count = 0

        def __aiter__(self):
            return self

        async def __anext__(self):
            self._count += 1
            return {"type": "audio", "data": b"A" * 64}

        async def aclose(self) -> None:
            closed_flag[0] = True

    class _FloodCommunicate:
        def __init__(self, **_kwargs) -> None:
            pass

        def stream(self):
            return _FloodStream()

    monkeypatch.setitem(sys.modules, "edge_tts", SimpleNamespace(Communicate=_FloodCommunicate))
    edge = EdgeTtsAdapter(max_audio_bytes=100)
    with pytest.raises(AiProviderUnavailableError) as exc_info:
        edge.synthesize("Prueba de desborde.")
    assert exc_info.value.context["max_audio_bytes"] == 100
    assert closed_flag[0] is True


def test_concurrent_saturation_rejects_excess_and_recovers_cleanly() -> None:
    class _SlowAsyncTts:
        async def synthesize_async(self, _text: str) -> SynthesizedAudio:
            await asyncio.sleep(0.18)
            return SynthesizedAudio(b"MP3_OK", "audio/mpeg", "edge-tts:es-CO-SalomeNeural")

    timed = TimedTtsAdapter(_SlowAsyncTts(), timeout_seconds=0.30, max_concurrency=2)

    async def _exercise() -> tuple[int, int]:
        results = await asyncio.gather(
            *(timed.synthesize_async(f"Turno {idx}") for idx in range(5)),
            return_exceptions=True,
        )
        ok = sum(1 for r in results if isinstance(r, SynthesizedAudio))
        saturated = sum(
            1
            for r in results
            if isinstance(r, V2SpeechTimeoutError)
            and r.context.get("reason") == "concurrency_saturation"
        )
        return ok, saturated

    try:
        ok_count, saturated_count = asyncio.run(_exercise())
        assert ok_count == 2
        assert saturated_count == 3
        assert timed.in_flight_count == 0

        after = timed.synthesize("Solicitud posterior limpia.")
        assert after.audio_bytes == b"MP3_OK"
    finally:
        timed.close()


def test_opt_in_gemini_fallback_enforces_explicit_flag_and_quota(tmp_path: Path) -> None:
    opt_in_settings = Settings(
        _env_file=None,
        DATABASE_URL="sqlite:///:memory:",
        GEMINI_API_KEY="explicit-key",
        V2_ENABLE_GEMINI_TTS_FALLBACK=True,
        V2_GEMINI_TTS_MAX_FALLBACKS_PER_WINDOW=2,
        FDC_STORAGE_DIR=tmp_path,
    )
    chain = build_v2_tts_adapter(opt_in_settings)
    try:
        assert isinstance(chain, FallbackTtsAdapter)
        assert isinstance(chain._secondary, QuotaGuardedTtsAdapter)
    finally:
        close_v2_tts_resources(chain)

    calls = [0]

    class _FakeOptInGemini:
        def synthesize(self, _text: str) -> SynthesizedAudio:
            calls[0] += 1
            return SynthesizedAudio(b"WAV", "audio/wav", "gemini-opt-in")

    guarded = QuotaGuardedTtsAdapter(
        inner=_FakeOptInGemini(),
        quota_limiter=SlidingWindowRateLimiter(max_requests=1, window_seconds=60.0),
    )
    assert guarded.synthesize("Uno.").model_used == "gemini-opt-in"
    with pytest.raises(AiProviderUnavailableError) as exc_info:
        guarded.synthesize("Dos excede cuota.")
    assert exc_info.value.context["reason"] == "opt_in_quota_exhausted"
    assert exc_info.value.context["client_fallback"] == "browser_speech_synthesis"
    assert calls[0] == 1


def test_fastapi_lifespan_shutdown_closes_v2_tts_resources(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        DATABASE_URL="sqlite:///:memory:",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path,
    )
    cont = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=FakeDefenseDialogAdapter(),
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
    )
    app = FastAPI()
    register_fdc_module(app, container=cont)

    primary = cont.v2_tts_adapter._primary  # type: ignore[attr-defined]
    assert isinstance(primary, TimedTtsAdapter)
    assert primary.is_closed is False

    with TestClient(app) as client:
        resp = client.post("/api/v2/aura/speech", json={"script_id": "UNKNOWN_ID"})
        assert resp.status_code == 422
        assert primary.is_closed is False

    assert primary.is_closed is True
