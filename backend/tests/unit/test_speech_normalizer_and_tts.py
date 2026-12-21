"""Pruebas unitarias de normalización fonética, voz femenina TTS y failover rápido."""
import base64
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.application.use_cases.synthesize_aura_speech import SynthesizeAuraSpeechUseCase
from app.core.container import Container
from app.core.settings import Settings
from app.domain.entities.defense_enums import DefenseStateStatus, JuryProfile
from app.domain.entities.defense_session import DefenseSession, PlannedQuestion
from app.domain.exceptions.defense_exceptions import InvalidSpeechInputError
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.services.speech_normalizer import normalize_speech_text
from app.infrastructure.adapters.edge_tts_adapter import EdgeTtsAdapter, FallbackTtsAdapter
from app.infrastructure.adapters.gemini_tts_adapter import GeminiTtsAdapter


def test_normalize_speech_text_cleans_markdown_and_expands_abbreviations() -> None:
    raw = (
        "### Criterio **principal**\n"
        "- Revisa `F-DC-124`, p. ej. metodología vs. resultados, etc.\n"
        "¿El alcance fue aprox. de 10 casos? No. [Ver guía](https://example.com)"
    )
    out = normalize_speech_text(raw)
    assert "**" not in out
    assert "`" not in out
    assert "###" not in out
    assert "https://example.com" not in out
    assert "efe de ce ciento veinticuatro" in out
    assert "por ejemplo" in out
    assert "versus" in out
    assert "etcétera" in out
    assert "aproximadamente" in out
    assert "No." in out
    assert ".." not in out


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("4.29 / 5.00", "cuatro coma veintinueve sobre cinco"),
        ("4.29 sobre 5.00", "cuatro coma veintinueve sobre cinco"),
        ("4.05 / 5.00", "cuatro coma cero cinco sobre cinco"),
        ("5.00 / 5.00", "cinco sobre cinco"),
        ("3.5 / 5.0", "tres coma cinco sobre cinco"),
        ("Promedio 3.5.", "Promedio tres coma cinco."),
        ("Versión 2.0.1 activa.", "Versión 2.0.1 activa."),
    ],
)
def test_normalize_speech_text_converts_grades_and_decimals_without_breaking_versions(
    raw: str, expected: str
) -> None:
    assert normalize_speech_text(raw) == expected


def test_normalize_speech_text_pronounces_tutoia_and_uts_acronyms_clearly() -> None:
    raw = (
        "En TutoIA y AURA evaluamos tu F-DC-125 para las UTS y el grupo GRIIS "
        "usando PLN y un LLM en la FCNI."
    )
    out = normalize_speech_text(raw)
    assert out == (
        "En Tuto í a y Aura evaluamos tu efe de ce ciento veinticinco para las u te ese "
        "y el grupo Gris usando pe ele ene y un ele ele eme en la efe ce ene i."
    )


def test_synthesize_use_case_validates_raw_text_first_and_normalizes_for_tts() -> None:
    session = DefenseSession(
        id=uuid4(),
        fdc_document_id=uuid4(),
        jury_profile=JuryProfile.ESTANDAR_UTS,
        state=DefenseStateStatus.AURA_SPEAKING,
        current_question_index=0,
        planned_questions=[
            PlannedQuestion(
                index=0,
                thematic_axis="PROBLEMA",
                question_text="¿Cómo aporta TutoIA en las UTS con nota 4.29 / 5.00?",
                evaluation_focus="Claridad.",
            )
        ],
        custom_vocabulary=[],
        created_at=datetime.now(timezone.utc),
    )
    tts_calls: list[str] = []

    class _FakeRepo:
        def get_session(self, _sid):
            return session

        def list_turns(self, _sid):
            return []

        def update_session(self, _sess):
            pass

    class _FakeTts:
        def synthesize(self, text: str):
            tts_calls.append(text)
            return SimpleNamespace(audio_bytes=b"RIFF", mime_type="audio/wav", model_used="fake")

    class _FakeUow:
        def commit(self):
            pass

    uc = SynthesizeAuraSpeechUseCase(_FakeRepo(), _FakeTts(), _FakeUow())

    with pytest.raises(InvalidSpeechInputError):
        uc.execute(session.id, text="Texto no autorizado por la sesión.")
    assert tts_calls == []

    uc.execute(session.id, text="¿Cómo aporta TutoIA en las UTS con nota 4.29 / 5.00?")
    assert len(tts_calls) == 1
    assert "Tuto í a" in tts_calls[0]
    assert "u te ese" in tts_calls[0]
    assert "cuatro coma veintinueve sobre cinco" in tts_calls[0]
    assert session.active_prompt_text([]) == "¿Cómo aporta TutoIA en las UTS con nota 4.29 / 5.00?"


def test_gemini_tts_adapter_uses_female_aoede_and_colombian_teacher_direction() -> None:
    interactions_calls: list[dict] = []
    legacy_calls: list[dict] = []
    wav_payload = base64.b64encode(b"RIFF\x24\x00\x00\x00WAVEfmt ").decode("ascii")

    fake_client = SimpleNamespace(
        interactions=SimpleNamespace(
            create=lambda **kw: (
                interactions_calls.append(kw),
                SimpleNamespace(output_audio=SimpleNamespace(data=wav_payload, mime_type="audio/wav")),
            )[1]
        ),
        models=SimpleNamespace(
            generate_content=lambda **kw: (
                legacy_calls.append(kw),
                SimpleNamespace(
                    candidates=[
                        SimpleNamespace(
                            content=SimpleNamespace(
                                parts=[SimpleNamespace(inline_data=SimpleNamespace(data=b"RIFFWAVE"))]
                            )
                        )
                    ]
                ),
            )[1]
        ),
    )

    primary = GeminiTtsAdapter(
        api_key="k",
        model="gemini-3.8-flash-lite-tts",
        fallback_models=[],
        client_factory=lambda: fake_client,
    )
    out = primary.synthesize("Hola Pedro, cuéntame sobre tu proyecto.")
    assert out.model_used == "gemini-3.8-flash-lite-tts"
    assert interactions_calls[0]["api_version"] == "v1beta"
    assert interactions_calls[0]["response_modalities"] == ["audio"]
    assert interactions_calls[0]["generation_config"]["speech_config"] == [
        {"voice": "Aoede", "language": "es-CO"}
    ]
    style = interactions_calls[0]["input"][0]["annotations"][0]["style"]
    assert "profesora universitaria colombiana" in style
    assert "sin tono de noticiero" in style

    legacy = GeminiTtsAdapter(
        api_key="k",
        model="gemini-2.5-flash-preview-tts",
        fallback_models=[],
        client_factory=lambda: fake_client,
    )
    legacy.synthesize("Pregunta de cierre.")
    assert "NO leer estas instrucciones en voz alta" in legacy_calls[0]["contents"]
    assert legacy_calls[0]["config"].speech_config.voice_config.prebuilt_voice_config.voice_name == "Aoede"


def test_gemini_tts_client_uses_v1beta_api_version(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, object] = {}

    def _fake_builder(api_key: str, timeout_seconds: int, model_hint: str, api_version: str | None = None):
        captured["api_key"] = api_key
        captured["timeout_seconds"] = timeout_seconds
        captured["model_hint"] = model_hint
        captured["api_version"] = api_version
        return SimpleNamespace()

    monkeypatch.setattr(
        "app.infrastructure.adapters.gemini_tts_adapter.build_gemini_client",
        _fake_builder,
    )
    adapter = GeminiTtsAdapter("secret", "gemini-3.8-flash-lite-tts", [])
    adapter._client()
    assert captured == {
        "api_key": "secret",
        "timeout_seconds": 15,
        "model_hint": "gemini-3.8-flash-lite-tts",
        "api_version": "v1beta",
    }


def test_gemini_tts_budget_cuts_second_model_and_falls_back_to_edge() -> None:
    ticks = iter([0.0, 14.8, 14.8])
    attempted_models: list[str] = []

    def _slow_first_model(**kw):
        attempted_models.append(kw["model"])
        raise AiProviderUnavailableError("503 high demand", context={"status_code": 503})

    fake_client = SimpleNamespace(
        interactions=SimpleNamespace(create=_slow_first_model),
        models=SimpleNamespace(generate_content=_slow_first_model),
    )
    gemini = GeminiTtsAdapter(
        api_key="k",
        model="gemini-3.8-flash-lite-tts",
        fallback_models=["gemini-2.5-flash-preview-tts"],
        timeout_seconds=15,
        max_retries=0,
        client_factory=lambda: fake_client,
        clock=lambda: next(ticks),
    )

    class _FastEdge:
        def synthesize(self, text: str):
            return SimpleNamespace(audio_bytes=b"MP3_OK", mime_type="audio/mpeg", model_used="edge-tts:es-CO-SalomeNeural")

    fallback = FallbackTtsAdapter(gemini, _FastEdge(), "gemini", "edge")
    out = fallback.synthesize("Buen avance.")
    assert out.model_used == "edge-tts:es-CO-SalomeNeural"
    assert attempted_models == ["gemini-3.8-flash-lite-tts"]


def test_container_builds_tts_chain_for_gemini_and_edge_modes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for env_var in (
        "GEMINI_TTS_VOICE",
        "GEMINI_TTS_TIMEOUT_SECONDS",
        "EDGE_TTS_VOICE",
        "EDGE_TTS_RATE",
        "EDGE_TTS_PITCH",
    ):
        monkeypatch.delenv(env_var, raising=False)

    gemini_settings = Settings(
        _env_file=None,
        DATABASE_URL="sqlite:///:memory:",
        GEMINI_API_KEY="fake-key",
        TTS_PROVIDER="gemini",
        FDC_STORAGE_DIR=tmp_path,
    )
    gemini_chain = Container._build_tts_adapter(gemini_settings, None)
    assert isinstance(gemini_chain, FallbackTtsAdapter)
    assert gemini_chain._primary_name == "gemini"
    assert gemini_chain._secondary_name == "edge"
    assert isinstance(gemini_chain._primary, GeminiTtsAdapter)
    assert gemini_chain._primary._voice == "Aoede"
    assert gemini_chain._primary._timeout_seconds == 15
    assert isinstance(gemini_chain._secondary, EdgeTtsAdapter)
    assert gemini_chain._secondary._voice == "es-CO-SalomeNeural"
    assert gemini_chain._secondary._rate == "-6%"
    assert gemini_chain._secondary._pitch == "-3Hz"

    edge_settings = Settings(
        _env_file=None,
        DATABASE_URL="sqlite:///:memory:",
        GEMINI_API_KEY="fake-key",
        TTS_PROVIDER="edge",
        FDC_STORAGE_DIR=tmp_path,
    )
    edge_chain = Container._build_tts_adapter(edge_settings, None)
    assert isinstance(edge_chain, FallbackTtsAdapter)
    assert edge_chain._primary_name == "edge"
    assert edge_chain._secondary_name == "gemini"


@pytest.mark.parametrize(
    ("error_msg", "expected_reason"),
    [
        ("503 high demand", "high_demand"),
        ("Presupuesto de tiempo de Gemini TTS agotado", "timeout"),
        ("429 resource_exhausted", "quota"),
        ("Connection error while calling host", "network"),
    ],
)
def test_fallback_tts_adapter_propagates_reason_code(error_msg: str, expected_reason: str) -> None:
    class _Broken:
        def synthesize(self, _text: str):
            raise AiProviderUnavailableError(error_msg)

    class _Edge:
        def synthesize(self, _text: str):
            return SimpleNamespace(audio_bytes=b"MP3", mime_type="audio/mpeg", model_used="edge-tts:es-CO-SalomeNeural")

    out = FallbackTtsAdapter(_Broken(), _Edge(), "gemini", "edge").synthesize("Hola.")
    assert out.model_used == "edge-tts:es-CO-SalomeNeural"
    assert out.fallback_reason == expected_reason


def test_normalize_speech_text_handles_closing_message_with_pdf_and_grade() -> None:
    closing = (
        "Excelente cierre, Pedro y Oscar. Su calificación preliminar es 3.96 sobre 5.00, "
        "correspondiente al concepto APROBADO. Descarguen el acta oficial en PDF o Word "
        "y compártanla con el jurado docente UTS."
    )
    spoken = normalize_speech_text(closing)
    assert "tres coma noventa y seis sobre cinco" in spoken
    assert "pe de efe" in spoken
    assert "u te ese" in spoken
    assert "Aura" not in closing or "Aura" in spoken
