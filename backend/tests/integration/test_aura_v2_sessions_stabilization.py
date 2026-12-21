"""Pruebas de estabilización Fase 5.1.1: concurrencia, aislamiento V1, persistencia y Alembic 0004."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import threading
import time

from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from app.application.dto.fdc_ingestion_dto import FdcUploadCommand
from app.core.container import Container
from app.core.settings import BACKEND_DIR, Settings, get_settings
from app.domain.entities.fdc_document import FdcType
from app.infrastructure.adapters.v2_defense_planner_adapter import (
    HEURISTIC_V2_PLANNER_MODEL,
    HeuristicV2DefensePlannerAdapter,
)
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FDC_125_LINES, FakeAiAnalyzer, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


class _SlowThreadSafePlanner:
    def __init__(self, delay_s: float = 0.12, fail_first: bool = False) -> None:
        self._delay_s = delay_s
        self._fail_first = fail_first
        self._lock = threading.Lock()
        self.calls = 0
        self._inner = HeuristicV2DefensePlannerAdapter()

    def generate_v2_session_plan(self, payload):
        with self._lock:
            self.calls += 1
            call_num = self.calls
        time.sleep(self._delay_s)
        if self._fail_first and call_num == 1:
            raise RuntimeError("simulated planning failure")
        return self._inner.generate_v2_session_plan(payload)


def _build_env(
    tmp_path: Path,
    planner,
    *,
    db_name: str = "stab.db",
    auto_create: bool = True,
) -> tuple[TestClient, Container]:
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / db_name).as_posix()}",
        DB_AUTO_CREATE=auto_create,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path,
    )
    container = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=FakeDefenseDialogAdapter(),
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
        v2_tts_adapter=FakeTtsAdapter(),
        v2_session_planner=planner,
    )
    app = FastAPI()
    register_fdc_module(app, container=container)
    return TestClient(app), container


def _seed_fdc_125(container: Container) -> str:
    pdf_bytes = build_pdf(FDC_125_LINES)
    with container.session_factory() as db:
        view = container.fdc_facade(db).upload(
            FdcUploadCommand(filename="informe.pdf", content=pdf_bytes, fdc_type=FdcType.FDC_125)
        )
        return str(view.document.id)


def test_concurrent_v2_session_creation_plans_once_and_returns_single_session(tmp_path: Path) -> None:
    planner = _SlowThreadSafePlanner(delay_s=0.15)
    client, container = _build_env(tmp_path, planner)
    doc_id = _seed_fdc_125(container)

    def _call(idx: int):
        return client.post(
            "/api/v2/aura/sessions",
            json={"document_id": doc_id, "jury_profile": "ESTANDAR_UTS"},
            headers={"Idempotency-Key": f"concurrent-key-{idx % 2}"},
        )

    with ThreadPoolExecutor(max_workers=5) as pool:
        responses = list(pool.map(_call, range(5)))

    assert all(r.status_code in (200, 201) for r in responses)
    assert sum(1 for r in responses if r.status_code == 201) == 1
    assert sum(1 for r in responses if r.status_code == 200) == 4
    session_ids = {r.json()["session_id"] for r in responses}
    assert len(session_ids) == 1
    assert planner.calls == 1


def test_failed_planning_releases_reservation_and_persists_model_metadata_on_retry_and_get(
    tmp_path: Path,
) -> None:
    planner = _SlowThreadSafePlanner(delay_s=0.01, fail_first=True)
    client, container = _build_env(tmp_path, planner)
    doc_id = _seed_fdc_125(container)

    # Primera solicitud falla durante la planificación -> libera reserva PREPARING.
    try:
        failed_resp = client.post(
            "/api/v2/aura/sessions",
            json={"document_id": doc_id},
            headers={"Idempotency-Key": "release-key-1"},
        )
        assert failed_resp.status_code >= 500
    except RuntimeError:
        pass

    # Reintento con la misma clave debe crear correctamente la sesión (reserva liberada).
    created = client.post(
        "/api/v2/aura/sessions",
        json={"document_id": doc_id},
        headers={"Idempotency-Key": "release-key-1"},
    )
    assert created.status_code == 201
    body = created.json()
    assert body["ai_fallback_used"] is True
    assert body["planning_model_used"] == HEURISTIC_V2_PLANNER_MODEL

    # Reintento idempotente y GET conservan ai_fallback_used y planning_model_used persistidos.
    reused = client.post(
        "/api/v2/aura/sessions",
        json={"document_id": doc_id},
        headers={"Idempotency-Key": "release-key-1"},
    )
    assert reused.status_code == 200
    assert reused.json()["ai_fallback_used"] is True
    assert reused.json()["planning_model_used"] == HEURISTIC_V2_PLANNER_MODEL

    fetched = client.get(f"/api/v2/aura/sessions/{body['session_id']}")
    assert fetched.status_code == 200
    assert fetched.json()["ai_fallback_used"] is True
    assert fetched.json()["planning_model_used"] == HEURISTIC_V2_PLANNER_MODEL


def test_v1_endpoints_cannot_query_or_mutate_v2_sessions(tmp_path: Path) -> None:
    client, container = _build_env(tmp_path, HeuristicV2DefensePlannerAdapter())
    doc_id = _seed_fdc_125(container)

    v2_id = client.post("/api/v2/aura/sessions", json={"document_id": doc_id}).json()["session_id"]

    assert client.get(f"/api/v1/defense/sessions/{v2_id}").status_code == 404
    assert client.post(
        f"/api/v1/defense/sessions/{v2_id}/turns/text",
        json={"text": "Respuesta de prueba suficientemente larga para validar aislamiento."},
    ).status_code == 404
    assert client.post(f"/api/v1/defense/sessions/{v2_id}/tts", json={}).status_code == 404
    assert client.get(f"/api/v1/defense/sessions/{v2_id}/acta?format=pdf").status_code == 404
    assert client.get(f"/api/v1/validation/sessions/{v2_id}/evaluations").status_code == 404

    history = client.get("/api/v1/validation/history")
    assert history.status_code == 200
    assert all(item["session_id"] != v2_id for item in history.json()["items"])


def test_alembic_0004_upgrade_downgrade_and_auto_create_false(tmp_path: Path, monkeypatch) -> None:
    db_file = tmp_path / "alembic_0004.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    get_settings.cache_clear()
    cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    engine = create_engine(db_url)
    try:
        # Migrar hasta 0003 y sembrar una sesión V1 existente.
        alembic_command.upgrade(cfg, "0003")
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO projects (id, title, academic_program, modality, authors, status, created_at, updated_at) "
                    "VALUES ('11111111111111111111111111111111', 'Proyecto V1', 'Sistemas', 'DESARROLLO_TECNOLOGICO', '[]', 'ANALYZED', '2026-01-01', '2026-01-01')"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO fdc_documents (id, project_id, fdc_type, original_filename, mime_type, file_size_bytes, sha256_hash, storage_path, ingestion_status, created_at) "
                    "VALUES ('22222222222222222222222222222222', '11111111111111111111111111111111', 'FDC_125', 'v1.pdf', 'application/pdf', 100, 'abc', '/tmp/v1.pdf', 'ANALYZED', '2026-01-01')"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO defense_sessions (id, fdc_document_id, jury_profile, state, current_question_index, planned_questions, custom_vocabulary, created_at) "
                    "VALUES ('33333333333333333333333333333333', '22222222222222222222222222222222', 'ESTANDAR_UTS', 'AURA_SPEAKING', 0, '[]', '[]', '2026-01-01')"
                )
            )

        # Upgrade a 0004 conserva la fila V1 con valores por defecto y habilita DB_AUTO_CREATE=False.
        alembic_command.upgrade(cfg, "head")
        cols_up = {c["name"] for c in inspect(engine).get_columns("defense_sessions")}
        assert {
            "experience_version",
            "max_follow_ups_per_question",
            "idempotency_key",
            "ai_fallback_used",
            "planning_model_used",
        } <= cols_up

        client, container = _build_env(
            tmp_path,
            HeuristicV2DefensePlannerAdapter(),
            db_name="alembic_0004.db",
            auto_create=False,
        )
        doc_id = _seed_fdc_125(container)
        resp = client.post("/api/v2/aura/sessions", json={"document_id": doc_id})
        assert resp.status_code == 201
        assert resp.json()["total_questions"] == 3
        container.engine.dispose()

        # Downgrade reversible a 0003 elimina limpiamente las columnas V2.
        alembic_command.downgrade(cfg, "0003")
        cols_down = {c["name"] for c in inspect(engine).get_columns("defense_sessions")}
        assert "experience_version" not in cols_down
        assert "ai_fallback_used" not in cols_down
    finally:
        engine.dispose()
        get_settings.cache_clear()
