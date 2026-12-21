"""Regresión de TutoIA 4.2A sobre 145bb0b, sin claves ni servicios externos.

Copiar a backend/tests/integration/ y ejecutar desde backend con
python -m pytest -q tests/integration/test_fdc_sse_cancelacion.py

Las cinco pruebas deben pasar tras la corrección. Se usa SQLite temporal y el
analizador de prueba del proyecto. El reloj simulado solo afecta al adaptador
SSE. Los límites reales de 5 s sirven para detectar bloqueos de la prueba.
"""
import asyncio
import json
import sqlite3
import threading
from types import SimpleNamespace

import pytest

from app.application.dto.fdc_ingestion_dto import FdcUploadCommand
from app.domain.entities.fdc_document import FdcType
from app.infrastructure.adapters import v2_sse_stream_adapter as sse
from app.infrastructure.db.repositories.sqlalchemy_fdc_repositories import (
    SqlAlchemyFdcAnalysisRepository,
)
from app.infrastructure.storage.local_file_storage import LocalFileStorage
from tests.conftest import FDC_125_LINES, FakeAiAnalyzer, build_pdf
from tests.integration.test_aura_v2_fdc_sse import _make_app_and_client


@pytest.fixture
def entorno(tmp_path, monkeypatch):
    ai = FakeAiAnalyzer()
    _, _, container = _make_app_and_client(tmp_path, analyzer=ai)
    cmd = FdcUploadCommand("prueba.pdf", build_pdf(FDC_125_LINES), FdcType.FDC_125)
    clock = SimpleNamespace(now=0.0)
    monkeypatch.setattr(sse, "time", SimpleNamespace(monotonic=lambda: clock.now))
    try:
        yield container, cmd, ai, clock
    finally:
        container.close()


def evento(frame):
    return json.loads(next(line[5:] for line in frame.splitlines() if line.startswith("data:")))


@pytest.mark.parametrize("causa", ["desconexion", "timeout"])
@pytest.mark.parametrize("fase", ["escritura", "antes_commit"])
def test_cancelacion_sin_trabajo_posterior(entorno, tmp_path, monkeypatch, fase, causa):
    container, cmd, ai, clock = entorno
    reached, release = threading.Event(), threading.Event()
    cls, method = (
        (LocalFileStorage, "save") if fase == "escritura"
        else (SqlAlchemyFdcAnalysisRepository, "add")
    )
    original = getattr(cls, method)

    def pause(*args, **kwargs):
        result = original(*args, **kwargs)
        reached.set()
        if not release.wait(5):
            raise RuntimeError("El consumidor no liberó el hilo")
        return result

    monkeypatch.setattr(cls, method, pause)

    async def disconnected():
        if reached.is_set():
            if causa == "desconexion":
                return True
            clock.now = 11.0
        return False

    async def consume():
        try:
            stream = sse.stream_fdc_analysis_events(container, cmd, disconnected, 10.0)
            return [evento(frame) async for frame in stream]
        finally:
            release.set()

    # asyncio.run espera el cierre del ejecutor de asyncio.to_thread.
    events = asyncio.run(asyncio.wait_for(consume(), timeout=4))
    assert reached.is_set()
    if causa == "timeout":
        assert events[-1]["message_code"] == "V2_ANALYSIS_TIMEOUT"
    else:
        assert all(e["event"] != "analysis_completed" for e in events)
    with sqlite3.connect(tmp_path / "test_sse.db") as conn:
        counts = conn.execute(
            "SELECT (SELECT COUNT(*) FROM projects), "
            "(SELECT COUNT(*) FROM fdc_documents), (SELECT COUNT(*) FROM fdc_analyses)"
        ).fetchone()
    conn.close()
    assert counts == (0, 0, 0), "Se persistieron datos tras cancelar antes del commit"
    if fase == "escritura":
        assert len(ai.analyze_calls) == 0, "Se inició el análisis después de cancelar"


def test_consumidor_lento_recibe_terminal_ya_producido(entorno, monkeypatch):
    container, cmd, _, clock = entorno
    done = threading.Event()
    worker = sse._execute_ingestion_worker

    def observed_worker(*args, **kwargs):
        try:
            return worker(*args, **kwargs)
        finally:
            done.set()

    monkeypatch.setattr(sse, "_execute_ingestion_worker", observed_worker)

    async def connected():
        return False

    async def consume():
        events = []
        async for frame in sse.stream_fdc_analysis_events(container, cmd, connected, 10.0):
            events.append(evento(frame))
            if events[-1]["event"] == "analysis_started":
                # El trabajo termina a tiempo y el consumidor retoma la lectura
                # después del plazo, con el resultado ya producido.
                assert await asyncio.to_thread(done.wait, 5)
                clock.now = 11.0
        return events

    events = asyncio.run(asyncio.wait_for(consume(), timeout=7))
    terminal = [e["event"] for e in events if e["event"] in {"analysis_error", "analysis_completed"}]
    assert terminal == ["analysis_completed"], "Se perdió la confirmación ya producida"
