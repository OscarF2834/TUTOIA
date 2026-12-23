"""Pruebas de integración SSE de POST /api/v2/aura/fdc/upload-stream."""
import asyncio
import json
from pathlib import Path
import threading
import time

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import uvicorn

from app.application.dto.fdc_ingestion_dto import FdcUploadCommand
from app.core.container import Container
from app.core.settings import Settings
from app.domain.entities.fdc_document import FdcType
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.infrastructure.adapters.v2_sse_stream_adapter import stream_fdc_analysis_events
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FDC_125_LINES, FakeAiAnalyzer, build_docx, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter

EXPECTED_SUCCESS_SEQUENCE = [
    "document_received",
    "validation_started",
    "extraction_started",
    "extraction_completed",
    "validation_completed",
    "analysis_started",
    "analysis_completed",
]


def _parse_sse_events(raw_text: str) -> list[dict]:
    events: list[dict] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        data_line = next((line[5:].strip() for line in block.splitlines() if line.startswith("data:")), None)
        if data_line:
            events.append(json.loads(data_line))
    return events


def _make_app_and_client(
    tmp_path: Path,
    analyzer=None,
    max_mb: int = 20,
    timeout_s: float = 15.0,
) -> tuple[FastAPI, TestClient, Container]:
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / 'test_sse.db').as_posix()}",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path,
        FDC_MAX_UPLOAD_MB=max_mb,
        V2_ANALYSIS_STREAM_TIMEOUT_SECONDS=timeout_s,
    )
    container = Container(
        settings=settings,
        analyzer=analyzer or FakeAiAnalyzer(),
        dialog_adapter=FakeDefenseDialogAdapter(),
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
    )
    container.init_db()
    app = FastAPI()
    register_fdc_module(app, container=container)
    return app, TestClient(app), container


def test_sse_valid_pdf_and_reuse_in_module_1_without_duplicate_analysis(tmp_path: Path) -> None:
    analyzer = FakeAiAnalyzer()
    _, client, _ = _make_app_and_client(tmp_path, analyzer=analyzer)
    resp = client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("informe.pdf", build_pdf(FDC_125_LINES), "application/pdf")},
        data={"fdc_type": "FDC_125"},
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("text/event-stream")
    events = _parse_sse_events(resp.text)
    assert [e["event"] for e in events] == EXPECTED_SUCCESS_SEQUENCE
    assert [e["seq"] for e in events] == list(range(1, len(events) + 1))
    assert len({e["event_id"] for e in events}) == len(events)
    assert len({e["analysis_id"] for e in events}) == 1
    assert len(analyzer.analyze_calls) == 1

    completed = events[-1]
    assert "central_problem" not in json.dumps(events)
    reused = client.get(f"/api/v1/fdc/{completed['data']['document_id']}")
    assert reused.status_code == 200
    assert reused.json()["project"]["title"] == "Plataforma inteligente de apoyo a sustentaciones académicas"
    assert len(analyzer.analyze_calls) == 1


def test_sse_valid_docx_succeeds(tmp_path: Path) -> None:
    _, client, _ = _make_app_and_client(tmp_path)
    docx_mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    resp = client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("informe.docx", build_docx(FDC_125_LINES), docx_mime)},
        data={"fdc_type": "FDC_125"},
    )
    assert resp.status_code == 200
    events = _parse_sse_events(resp.text)
    assert [e["event"] for e in events] == EXPECTED_SUCCESS_SEQUENCE


def test_pre_stream_http_errors_for_empty_invalid_type_and_size(tmp_path: Path) -> None:
    _, client, _ = _make_app_and_client(tmp_path, max_mb=1)
    empty = client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("vacio.pdf", b"", "application/pdf")},
        data={"fdc_type": "FDC_125"},
    )
    assert empty.status_code == 422
    assert empty.json()["code"] == "FDC_EMPTY_FILE"

    bad_ext = client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("notas.txt", b"hola", "text/plain")},
        data={"fdc_type": "FDC_125"},
    )
    assert bad_ext.status_code == 415
    assert bad_ext.json()["code"] == "FDC_UNSUPPORTED_FORMAT"

    wrong_fdc = client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("propuesta.pdf", build_pdf(FDC_125_LINES), "application/pdf")},
        data={"fdc_type": "FDC_124"},
    )
    assert wrong_fdc.status_code == 422
    assert wrong_fdc.json()["code"] == "FDC_UNSUPPORTED_TYPE"

    oversized = client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("grande.pdf", b"%PDF-" + (b"0" * (1024 * 1024 + 50)), "application/pdf")},
        data={"fdc_type": "FDC_125"},
    )
    assert oversized.status_code == 413
    assert oversized.json()["code"] == "FDC_FILE_TOO_LARGE"


def test_in_stream_extraction_error_ai_error_and_timeout(tmp_path: Path) -> None:
    _, client, _ = _make_app_and_client(tmp_path)
    corrupt_resp = client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("danado.pdf", b"%PDF-corrupto", "application/pdf")},
        data={"fdc_type": "FDC_125"},
    )
    assert corrupt_resp.status_code == 200
    corrupt_events = _parse_sse_events(corrupt_resp.text)
    assert corrupt_events[-1]["event"] == "analysis_error"
    assert sum(1 for e in corrupt_events if e["event"] in ("analysis_completed", "analysis_error")) == 1

    class _FailingAnalyzer(FakeAiAnalyzer):
        def analyze(self, file_ref, strategy, model_override=None):
            raise AiProviderUnavailableError("Gemini temporalmente no disponible")

    _, ai_err_client, _ = _make_app_and_client(tmp_path / "ai_err", analyzer=_FailingAnalyzer())
    ai_resp = ai_err_client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("informe.pdf", build_pdf(FDC_125_LINES), "application/pdf")},
        data={"fdc_type": "FDC_125"},
    )
    ai_events = _parse_sse_events(ai_resp.text)
    assert ai_events[-1]["event"] == "analysis_error"
    assert ai_events[-1]["data"]["error_code"] == "AI_PROVIDER_UNAVAILABLE"

    class _SlowAnalyzer(FakeAiAnalyzer):
        def analyze(self, file_ref, strategy, model_override=None):
            time.sleep(0.5)
            return super().analyze(file_ref, strategy, model_override)

    _, timeout_client, _ = _make_app_and_client(tmp_path / "timeout", analyzer=_SlowAnalyzer(), timeout_s=0.2)
    to_resp = timeout_client.post(
        "/api/v2/aura/fdc/upload-stream",
        files={"file": ("informe.pdf", build_pdf(FDC_125_LINES), "application/pdf")},
        data={"fdc_type": "FDC_125"},
    )
    to_events = _parse_sse_events(to_resp.text)
    assert to_events[-1]["event"] == "analysis_error"
    assert to_events[-1]["data"]["error_code"] == "V2_ANALYSIS_TIMEOUT"


def test_disconnect_cancels_cooperatively_and_two_streams_are_isolated(tmp_path: Path) -> None:
    app, _, container = _make_app_and_client(tmp_path)
    cmd = FdcUploadCommand("informe.pdf", build_pdf(FDC_125_LINES), FdcType.FDC_125)
    polls = [0]

    async def _is_disconnected() -> bool:
        polls[0] += 1
        return polls[0] >= 2

    async def _consume_disconnect() -> list[str]:
        chunks = []
        async for frame in stream_fdc_analysis_events(container, cmd, _is_disconnected, 5.0):
            chunks.append(frame)
        return chunks

    emitted = asyncio.run(_consume_disconnect())
    assert len(emitted) < len(EXPECTED_SUCCESS_SEQUENCE)

    async def _run_parallel() -> tuple[list[dict], list[dict]]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            r1, r2 = await asyncio.gather(
                ac.post(
                    "/api/v2/aura/fdc/upload-stream",
                    files={"file": ("a.pdf", build_pdf(FDC_125_LINES), "application/pdf")},
                    data={"fdc_type": "FDC_125"},
                ),
                ac.post(
                    "/api/v2/aura/fdc/upload-stream",
                    files={"file": ("b.pdf", build_pdf(FDC_125_LINES), "application/pdf")},
                    data={"fdc_type": "FDC_125"},
                ),
            )
            return _parse_sse_events(r1.text), _parse_sse_events(r2.text)

    ev1, ev2 = asyncio.run(_run_parallel())
    assert [e["event"] for e in ev1] == EXPECTED_SUCCESS_SEQUENCE
    assert [e["event"] for e in ev2] == EXPECTED_SUCCESS_SEQUENCE
    assert ev1[0]["analysis_id"] != ev2[0]["analysis_id"]
    assert ev1[-1]["data"]["document_id"] != ev2[-1]["data"]["document_id"]


def test_live_http_server_delivers_sse_events_progressively_before_analysis_finishes(tmp_path: Path) -> None:
    analysis_entered = threading.Event()
    release_analysis = threading.Event()

    class _GatedAnalyzer(FakeAiAnalyzer):
        def analyze(self, file_ref, strategy, model_override=None):
            analysis_entered.set()
            release_analysis.wait(timeout=5.0)
            return super().analyze(file_ref, strategy, model_override)

    app, _, _ = _make_app_and_client(tmp_path, analyzer=_GatedAnalyzer(), timeout_s=10.0)
    config = uvicorn.Config(app, host="127.0.0.1", port=18089, log_level="error")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    async def _stream_check() -> tuple[list[str], bool]:
        while not server.started:
            await asyncio.sleep(0.05)
        early_events: list[str] = []
        completed_received = False
        async with httpx.AsyncClient(timeout=10.0, trust_env=False) as client:
            async with client.stream(
                "POST",
                "http://127.0.0.1:18089/api/v2/aura/fdc/upload-stream",
                files={"file": ("informe.pdf", build_pdf(FDC_125_LINES), "application/pdf")},
                data={"fdc_type": "FDC_125"},
            ) as response:
                assert response.status_code == 200
                async for line in response.aiter_lines():
                    if not line.startswith("event:"):
                        continue
                    event_name = line.split(":", 1)[1].strip()
                    if not release_analysis.is_set():
                        early_events.append(event_name)
                        if event_name == "analysis_started":
                            assert not completed_received
                            release_analysis.set()
                    elif event_name == "analysis_completed":
                        completed_received = True
        return early_events, completed_received

    try:
        early_events, completed_received = asyncio.run(_stream_check())
        assert early_events == EXPECTED_SUCCESS_SEQUENCE[:-1]
        assert completed_received is True
    finally:
        release_analysis.set()
        server.should_exit = True
        thread.join(timeout=5.0)
