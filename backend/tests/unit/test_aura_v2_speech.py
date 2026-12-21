"""Pruebas unitarias de guiones autorizados, seguridad, timeouts y cableado TTS de TutoIA V2."""
from pathlib import Path
import time

import pytest

from app.application.dto.aura_v2_dtos import SynthesizeV2SpeechCommand
from app.application.use_cases.synthesize_v2_speech import SynthesizeV2SpeechUseCase
from app.core.container import Container
from app.core.settings import Settings
from app.core.v2_container_wiring import (
    V2_EDGE_TTS_PITCH,
    V2_EDGE_TTS_RATE,
    V2_PRIMARY_COLOMBIAN_VOICE,
    build_v2_tts_adapter,
)
from app.domain.services.v2_speech_normalizer import normalize_v2_speech_text
from app.domain.exceptions.aura_v2_exceptions import (
    InvalidV2ScriptParamsError,
    UnsupportedV2ScriptError,
    V2SpeechRateLimitExceededError,
    V2SpeechTimeoutError,
)
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.ports.defense_ai_ports import SynthesizedAudio
from app.domain.strategies.aura_v2_script_policy import (
    V2ScriptId,
    render_authorized_v2_script,
)
from app.infrastructure.adapters.edge_tts_adapter import EdgeTtsAdapter, FallbackTtsAdapter
from app.infrastructure.adapters.gemini_tts_adapter import GeminiTtsAdapter
from app.infrastructure.adapters.v2_rate_limiter_adapter import SlidingWindowRateLimiter
from app.infrastructure.adapters.v2_tts_safety_adapters import TimedTtsAdapter


class _RecordingTts:
    def __init__(self, payload: bytes = b"ID3_MP3_OK") -> None:
        self.calls: list[str] = []
        self._payload = payload

    def synthesize(self, text: str) -> SynthesizedAudio:
        self.calls.append(text)
        return SynthesizedAudio(
            audio_bytes=self._payload,
            mime_type="audio/mpeg",
            model_used="edge-tts:es-CO-SalomeNeural",
        )


def test_all_authorized_static_scripts_render_and_reject_extra_params() -> None:
    static_ids = [
        V2ScriptId.WELCOME_INTRO,
        V2ScriptId.REQUEST_FDC_125,
        V2ScriptId.ANALYSIS_STARTED,
        V2ScriptId.ANALYSIS_REVIEWING_OBJECTIVES,
        V2ScriptId.ANALYSIS_REVIEWING_METHODOLOGY,
        V2ScriptId.ANALYSIS_COMPLETED_GENERIC,
        V2ScriptId.DEFENSE_STARTING,
        V2ScriptId.INTERRUPT_ACKNOWLEDGED,
    ]
    for item in static_ids:
        resolved_id, rendered = render_authorized_v2_script(item.value)
        assert resolved_id == item
        assert len(rendered) >= 15

    with pytest.raises(InvalidV2ScriptParamsError) as exc_info:
        render_authorized_v2_script("WELCOME_INTRO", {"custom_text": "Texto libre prohibido"})
    assert exc_info.value.code == "V2_INVALID_SCRIPT_PARAMS"


def test_dynamic_scripts_validate_and_adapt_singular_team_and_anonymous() -> None:
    _, with_authors = render_authorized_v2_script(
        "ANALYSIS_COMPLETED_WITH_METADATA",
        {
            "project_title": "Plataforma inteligente de sustentaciones UTS",
            "student_names": "Ana María y Pedro Pérez",
        },
    )
    assert "Plataforma inteligente de sustentaciones UTS" in with_authors
    assert "Ana María y Pedro Pérez" in with_authors

    _, without_authors = render_authorized_v2_script(
        "ANALYSIS_COMPLETED_WITH_METADATA",
        {"project_title": "Sistema de monitoreo energético"},
    )
    assert "presentado por" not in without_authors

    _, solo_ready = render_authorized_v2_script("ASK_READY_CONFIRMATION", {"student_names": "Camila"})
    _, team_ready = render_authorized_v2_script("ASK_READY_CONFIRMATION", {"student_names": "Camila y Mateo"})
    _, anon_ready = render_authorized_v2_script("ASK_READY_CONFIRMATION", {})
    assert "¿Estás preparado para iniciar?" in solo_ready
    assert "tres preguntas principales" in solo_ready
    assert "¿Están preparados para iniciar?" in team_ready
    assert "¿Podemos iniciar la sustentación?" in anon_ready


@pytest.mark.parametrize(
    ("script_id", "params", "expected_exc"),
    [
        ("ARBITRARY_FREE_TEXT", {}, UnsupportedV2ScriptError),
        ("ANALYSIS_COMPLETED_WITH_METADATA", {}, InvalidV2ScriptParamsError),
        ("ANALYSIS_COMPLETED_WITH_METADATA", {"project_title": "abc"}, InvalidV2ScriptParamsError),
        ("ANALYSIS_COMPLETED_WITH_METADATA", {"project_title": "A" * 185}, InvalidV2ScriptParamsError),
        ("ANALYSIS_COMPLETED_WITH_METADATA", {"project_title": "Visita https://malicioso.co"}, InvalidV2ScriptParamsError),
        ("ANALYSIS_COMPLETED_WITH_METADATA", {"project_title": "Proyecto <script>alert(1)</script>"}, InvalidV2ScriptParamsError),
        ("ASK_READY_CONFIRMATION", {"student_names": "Pedro 12345"}, InvalidV2ScriptParamsError),
    ],
)
def test_script_policy_rejects_unauthorized_ids_and_malicious_params_without_leaking_values(
    script_id: str,
    params: dict[str, str],
    expected_exc: type[Exception],
) -> None:
    with pytest.raises(expected_exc) as exc_info:
        render_authorized_v2_script(script_id, params)
    serialized_ctx = str(getattr(exc_info.value, "context", {}))
    assert "malicioso" not in serialized_ctx
    assert "<script>" not in serialized_ctx


def test_synthesize_v2_use_case_normalizes_acronyms_and_guards_output_size() -> None:
    tts = _RecordingTts()
    limiter = SlidingWindowRateLimiter(max_requests=5, window_seconds=60.0)
    uc = SynthesizeV2SpeechUseCase(
        tts_port=tts,
        rate_limiter=limiter,
        text_normalizer=normalize_v2_speech_text,
    )

    res = uc.execute(SynthesizeV2SpeechCommand(script_id="REQUEST_FDC_125", client_key="c1"))
    assert res.script_id == "REQUEST_FDC_125"
    assert res.audio_bytes == b"ID3_MP3_OK"
    assert len(tts.calls) == 1
    assert "efe de ce, ciento veinticinco" in tts.calls[0]
    assert "Tutoía" in normalize_v2_speech_text("Bienvenido a TutoIA y AURA con F-DC-125.")
    assert "Aura" in normalize_v2_speech_text("Bienvenido a TutoIA y AURA con F-DC-125.")

    oversized_uc = SynthesizeV2SpeechUseCase(
        tts_port=_RecordingTts(payload=b"X" * 128),
        rate_limiter=limiter,
        max_audio_bytes=64,
    )
    with pytest.raises(AiProviderUnavailableError):
        oversized_uc.execute(SynthesizeV2SpeechCommand(script_id="WELCOME_INTRO", client_key="c1"))


def test_sliding_window_rate_limiter_enforces_quota_and_bounds_memory() -> None:
    now = [100.0]
    limiter = SlidingWindowRateLimiter(
        max_requests=2,
        window_seconds=30.0,
        max_tracked_clients=8,
        clock=lambda: now[0],
    )
    limiter.check_and_record("alumno-1")
    limiter.check_and_record("alumno-1")
    with pytest.raises(V2SpeechRateLimitExceededError) as exc_info:
        limiter.check_and_record("alumno-1")
    assert exc_info.value.context["retry_after_seconds"] == 30

    now[0] = 131.0
    limiter.check_and_record("alumno-1")

    for idx in range(25):
        limiter.check_and_record(f"cliente-{idx}")
    assert limiter.tracked_clients_count <= 8


def test_timed_tts_adapter_enforces_timeout_and_closes_cleanly() -> None:
    class _HangingTts:
        def synthesize(self, _text: str) -> SynthesizedAudio:
            time.sleep(0.35)
            return SynthesizedAudio(b"LATE", "audio/mpeg", "edge-tts:es-CO-SalomeNeural")

    timed = TimedTtsAdapter(_HangingTts(), timeout_seconds=0.06, max_concurrency=2)
    try:
        with pytest.raises(V2SpeechTimeoutError) as exc_info:
            timed.synthesize("Hola.")
        assert exc_info.value.code == "V2_SPEECH_TIMEOUT"
    finally:
        timed.close()

    with pytest.raises(V2SpeechTimeoutError):
        timed.synthesize("Despues de cerrar.")


def test_v2_container_wiring_disables_gemini_tts_by_default_even_with_api_key(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        DATABASE_URL="sqlite:///:memory:",
        GEMINI_API_KEY="fake-existing-key",
        TTS_PROVIDER="gemini",
        GEMINI_TTS_VOICE="Aoede",
        EDGE_TTS_VOICE="es-MX-DaliaNeural",
        FDC_STORAGE_DIR=tmp_path,
    )
    cont = Container(settings=settings)
    try:
        assert isinstance(cont.tts_adapter, FallbackTtsAdapter)
        assert cont.tts_adapter._primary_name == "gemini"
        assert isinstance(cont.tts_adapter._primary, GeminiTtsAdapter)

        v2_chain = cont.v2_tts_adapter
        assert isinstance(v2_chain, FallbackTtsAdapter)
        assert v2_chain._primary_name == "edge"
        assert v2_chain._secondary is None
        assert isinstance(v2_chain._primary, TimedTtsAdapter)
        assert isinstance(v2_chain._primary._inner, EdgeTtsAdapter)
        assert v2_chain._primary._inner._voice == V2_PRIMARY_COLOMBIAN_VOICE
        assert v2_chain._primary._inner._rate == V2_EDGE_TTS_RATE == "+5%"
        assert v2_chain._primary._inner._pitch == V2_EDGE_TTS_PITCH == "+0Hz"
    finally:
        cont.close()
