"""Contrato de transcripción V2 con SQLite, multipart y proveedor simulado."""
import io
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4
import wave

import pytest
from sqlalchemy import text

from app.domain.entities.fdc_document import FdcType
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.infrastructure.adapters.gemini_transcribe_adapter import GeminiTranscribeAdapter
from app.infrastructure.adapters.v2_rate_limiter_adapter import SlidingWindowRateLimiter
from tests.integration.test_aura_v2_sessions_api import _make_v2_test_env, _seed_fdc_document


def _wav() -> bytes:
    data = io.BytesIO()
    with wave.open(data, "wb") as output:
        output.setparams((1, 2, 8000, 0, "NONE", "none"))
        output.writeframes(b"\x00\x20\x00\xe0" * 512)
    return data.getvalue()


@pytest.fixture
def session(tmp_path: Path):
    client, container, _, _ = _make_v2_test_env(tmp_path)
    doc = _seed_fdc_document(container, FdcType.FDC_125)
    response = client.post("/api/v2/aura/sessions", json={"document_id": doc})
    assert response.status_code == 201
    return client, container, response.json()["session_id"]


def _send(client, sid, *, data=None, mime="audio/wav", index=0, follow=False):
    return client.post(
        f"/api/v2/aura/sessions/{sid}/transcriptions",
        data={"question_index": index, "is_follow_up": str(follow).lower()},
        files={"audio": ("estudiante.wav", _wav() if data is None else data, mime)},
    )


def test_gemini_receives_audio_and_project_vocabulary_offline(session):
    client, container, sid = session
    vocabulary = client.get(f"/api/v2/aura/sessions/{sid}").json()["custom_vocabulary"]
    generate = Mock(return_value=SimpleNamespace(text="  La propuesta es viable.  "))
    fake_client = SimpleNamespace(models=SimpleNamespace(generate_content=generate))
    container.stt_adapter = GeminiTranscribeAdapter(api_key="", client_factory=lambda: fake_client)
    response = _send(client, sid)
    assert response.status_code == 200
    assert response.json()["transcript"] == "La propuesta es viable."
    generate.assert_called_once()
    audio, prompt = generate.call_args.kwargs["contents"]
    assert audio.inline_data.data == _wav()
    assert audio.inline_data.mime_type == "audio/wav"
    assert "es-CO" in prompt
    assert vocabulary and all(term in prompt for term in vocabulary[:50])


def test_transcript_is_private_and_does_not_advance_or_evaluate(session):
    client, container, sid = session
    before = client.get(f"/api/v2/aura/sessions/{sid}").json()
    stt = container.stt_adapter
    stt.transcript = "  La validación se hizo en dos etapas.  "
    response = _send(client, sid)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "session_id": sid, "question_index": 0, "is_follow_up": False,
        "transcript": stt.transcript.strip(),
    }
    assert len(stt.calls) == 1
    assert stt.calls[0]["custom_vocabulary"] == before["custom_vocabulary"]
    assert stt.calls[0]["filename"] == "respuesta.wav"
    assert client.get(f"/api/v2/aura/sessions/{sid}").json() == before
    with container.session_factory() as db:
        assert db.scalar(text("SELECT count(*) FROM defense_turns")) == 0


@pytest.mark.parametrize("state", ["PREPARING", "COMPLETED", "EVALUATING_TURN"])
def test_inactive_session_never_calls_stt(session, state):
    client, container, sid = session
    with container.session_factory() as db:
        db.execute(text("UPDATE defense_sessions SET state = :state"), {"state": state})
        db.commit()
    assert _send(client, sid).status_code == 409
    assert not container.stt_adapter.calls


def test_isolation_and_stale_questions(session):
    client, container, sid = session
    doc = _seed_fdc_document(container, FdcType.FDC_124)
    v1 = client.post("/api/v1/defense/sessions", json={
        "fdc_document_id": doc, "jury_profile": "ESTANDAR_UTS",
    }).json()
    for other in (uuid4(), v1["session_id"]):
        assert _send(client, other).status_code == 404
    assert _send(client, sid, index=1).status_code == 409
    assert _send(client, sid, follow=True).status_code == 409
    assert not container.stt_adapter.calls


def test_invalid_files_are_rejected_before_stt(session):
    client, container, sid = session
    assert _send(client, sid, data=b"").status_code == 422
    assert _send(client, sid, data=b"texto").status_code == 415
    assert _send(client, sid, mime="audio/ogg").status_code == 415
    assert _send(client, sid, mime="text/plain").status_code == 415
    container.settings.DEFENSE_MAX_AUDIO_MB = 1
    assert _send(client, sid, data=_wav() + bytes(1024 * 1024)).status_code == 413
    assert not container.stt_adapter.calls


@pytest.mark.parametrize(("mime", "prefix"), [
    ("audio/webm;codecs=opus", b"\x1a\x45\xdf\xa3\x9f\x42\x82\x84webm"),
    ("audio/ogg", b"OggS"),
])
def test_browser_mime_and_quota(session, mime, prefix):
    client, container, sid = session
    container.v2_rate_limiter = SlidingWindowRateLimiter(max_requests=1)
    assert _send(client, sid, data=prefix + bytes(1024), mime=mime).status_code == 200
    assert container.stt_adapter.calls[0]["mime_type"] == mime.split(";")[0]
    assert _send(client, sid).status_code == 429
    assert len(container.stt_adapter.calls) == 1


def test_silence_and_provider_errors(session, monkeypatch):
    client, container, sid = session
    container.stt_adapter.transcript = "    "
    assert _send(client, sid).status_code == 422

    def unavailable(**kwargs):
        raise AiProviderUnavailableError("detalle interno", {"reason": "dato privado"})

    monkeypatch.setattr(container.stt_adapter, "transcribe", unavailable)
    response = _send(client, sid)
    assert response.status_code == 502
    assert "dato privado" not in response.text and "detalle interno" not in response.text
    container.stt_adapter = GeminiTranscribeAdapter(api_key="")
    assert _send(client, sid).status_code == 503
