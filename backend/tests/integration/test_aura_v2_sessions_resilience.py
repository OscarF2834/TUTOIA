"""Pruebas Fase 5.1.2: recuperación de reservas PREPARING, GET seguro y migración desde 5.1."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import threading
import time
from uuid import UUID, uuid4

from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from app.application.dto.fdc_ingestion_dto import FdcUploadCommand
from app.core.container import Container
from app.core.settings import BACKEND_DIR, Settings, get_settings
from app.domain.entities.defense_enums import DefenseStateStatus, JuryProfile
from app.domain.entities.defense_session import DefenseSession
from app.domain.entities.fdc_document import FdcType
from app.infrastructure.adapters.v2_defense_planner_adapter import (
    HeuristicV2DefensePlannerAdapter,
)
from app.infrastructure.db.repositories.sqlalchemy_defense_repository import (
    SqlAlchemyDefenseRepository,
)
from app.infrastructure.db.schema_migrations import ensure_defense_session_v2_columns
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FDC_125_LINES, FakeAiAnalyzer, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


class _GatePlanner:
    """Planificador determinista sincronizable con eventos para inspeccionar PREPARING."""

    def __init__(self, enter_event: threading.Event | None = None, release_event: threading.Event | None = None) -> None:
        self._enter = enter_event
        self._release = release_event
        self._lock = threading.Lock()
        self.calls = 0
        self._inner = HeuristicV2DefensePlannerAdapter()

    def generate_v2_session_plan(self, payload):
        with self._lock:
            self.calls += 1
        if self._enter is not None:
            self._enter.set()
        if self._release is not None:
            self._release.wait(timeout=5.0)
        return self._inner.generate_v2_session_plan(payload)


def _make_env(tmp_path: Path, planner, ttl_s: float = 60.0) -> tuple[TestClient, Container]:
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / 'resilience.db').as_posix()}",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path,
        V2_SESSION_PREPARING_TTL_SECONDS=ttl_s,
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


def _seed_fdc(container: Container) -> str:
    pdf_bytes = build_pdf(FDC_125_LINES)
    with container.session_factory() as db:
        view = container.fdc_facade(db).upload(
            FdcUploadCommand(filename="informe.pdf", content=pdf_bytes, fdc_type=FdcType.FDC_125)
        )
        return str(view.document.id)


def test_abandoned_preparing_reservation_is_atomically_reclaimed_after_restart(tmp_path: Path) -> None:
    planner = _GatePlanner()
    client, container = _make_env(tmp_path, planner, ttl_s=0.1)
    doc_id = _seed_fdc(container)
    abandoned_id = uuid4()

    # Simula reserva PREPARING abandonada tras un reinicio abrupto del proceso.
    with container.session_factory() as db:
        repo = SqlAlchemyDefenseRepository(db)
        repo.add_session(
            DefenseSession(
                id=abandoned_id,
                fdc_document_id=UUID(doc_id),
                jury_profile=JuryProfile.ESTANDAR_UTS,
                state=DefenseStateStatus.PREPARING,
                current_question_index=0,
                planned_questions=[],
                custom_vocabulary=[],
                created_at=datetime.now(timezone.utc) - timedelta(seconds=30),
                experience_version="v2",
                max_follow_ups_per_question=1,
                idempotency_key="abandoned-restart-key",
            )
        )
        db.commit()

    # 4 hilos concurrentes intentan crear la sesión -> recuperan atómicamente y planifican 1 sola vez.
    def _post(_idx: int):
        return client.post(
            "/api/v2/aura/sessions",
            json={"document_id": doc_id},
            headers={"Idempotency-Key": "abandoned-restart-key"},
        )

    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(_post, range(4)))

    assert all(r.status_code in (200, 201) for r in responses)
    assert sum(1 for r in responses if r.status_code == 201) == 1
    assert planner.calls == 1
    session_ids = {r.json()["session_id"] for r in responses}
    assert len(session_ids) == 1
    assert next(iter(session_ids)) != str(abandoned_id)
    assert responses[0].json()["state"] == "AURA_SPEAKING"


def test_active_planning_is_protected_and_get_during_preparing_never_returns_500(tmp_path: Path) -> None:
    entered = threading.Event()
    release = threading.Event()
    planner = _GatePlanner(enter_event=entered, release_event=release)
    client, container = _make_env(tmp_path, planner, ttl_s=30.0)
    doc_id = _seed_fdc(container)

    post_result: dict = {}

    def _run_primary_post():
        post_result["resp"] = client.post(
            "/api/v2/aura/sessions",
            json={"document_id": doc_id},
            headers={"Idempotency-Key": "active-plan-key"},
        )

    worker = threading.Thread(target=_run_primary_post)
    worker.start()
    assert entered.wait(timeout=3.0), "El planificador primario debió iniciar."

    # Recuperar el ID de la reserva activa en PREPARING y consultar GET.
    with container.session_factory() as db:
        active = SqlAlchemyDefenseRepository(db).get_active_session_for_document(UUID(doc_id), "v2")
        assert active is not None
        assert active.state == DefenseStateStatus.PREPARING
        preparing_id = str(active.id)

    get_preparing = client.get(f"/api/v2/aura/sessions/{preparing_id}")
    assert get_preparing.status_code == 200
    body = get_preparing.json()
    assert body["state"] == "PREPARING"
    assert body["active_question"] is None
    assert body["total_questions"] == 0
    assert len(body["evaluation_criteria"]) == 4

    # Liberar planificación y verificar transición limpia a AURA_SPEAKING sin duplicar llamadas.
    release.set()
    worker.join(timeout=5.0)
    assert post_result["resp"].status_code == 201
    assert post_result["resp"].json()["session_id"] == preparing_id
    assert planner.calls == 1

    get_ready = client.get(f"/api/v2/aura/sessions/{preparing_id}")
    assert get_ready.status_code == 200
    assert get_ready.json()["state"] == "AURA_SPEAKING"
    assert get_ready.json()["active_question"]["index"] == 0


def test_alembic_0004_handles_preexisting_5_1_columns_and_duplicate_active_v2_sessions(
    tmp_path: Path,
    monkeypatch,
) -> None:
    db_file = tmp_path / "from_5_1.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    get_settings.cache_clear()
    cfg = AlembicConfig(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    engine = create_engine(db_url)
    try:
        alembic_command.upgrade(cfg, "0003")

        # Simula BD heredada de Fase 5.1 con columnas/índices creados por DB_AUTO_CREATE y 2 sesiones V2 activas duplicadas.
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE defense_sessions ADD COLUMN experience_version VARCHAR(10) NOT NULL DEFAULT 'v1'"))
            conn.execute(text("ALTER TABLE defense_sessions ADD COLUMN max_follow_ups_per_question INTEGER NOT NULL DEFAULT 1"))
            conn.execute(text("ALTER TABLE defense_sessions ADD COLUMN idempotency_key VARCHAR(120)"))
            conn.execute(text("CREATE INDEX ix_defense_sessions_experience_version ON defense_sessions (experience_version)"))
            conn.execute(text("CREATE UNIQUE INDEX uq_defense_sessions_idempotency_key ON defense_sessions (idempotency_key)"))
            conn.execute(
                text(
                    "INSERT INTO projects (id, title, academic_program, modality, authors, status, created_at, updated_at) "
                    "VALUES ('11111111111111111111111111111111', 'Proyecto 5.1', 'Sistemas', 'DESARROLLO_TECNOLOGICO', '[]', 'ANALYZED', '2026-01-01', '2026-01-01')"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO fdc_documents (id, project_id, fdc_type, original_filename, mime_type, file_size_bytes, sha256_hash, storage_path, ingestion_status, created_at) "
                    "VALUES ('22222222222222222222222222222222', '11111111111111111111111111111111', 'FDC_125', 'doc.pdf', 'application/pdf', 100, 'abc', '/tmp/doc.pdf', 'ANALYZED', '2026-01-01')"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO defense_sessions (id, fdc_document_id, jury_profile, state, current_question_index, planned_questions, custom_vocabulary, created_at, experience_version, max_follow_ups_per_question) "
                    "VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '22222222222222222222222222222222', 'ESTANDAR_UTS', 'AURA_SPEAKING', 0, '[]', '[]', '2026-01-01 10:00:00', 'v2', 1)"
                )
            )
            conn.execute(
                text(
                    "INSERT INTO defense_sessions (id, fdc_document_id, jury_profile, state, current_question_index, planned_questions, custom_vocabulary, created_at, experience_version, max_follow_ups_per_question) "
                    "VALUES ('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '22222222222222222222222222222222', 'ESTANDAR_UTS', 'AURA_SPEAKING', 0, '[]', '[]', '2026-01-01 11:00:00', 'v2', 1)"
                )
            )

        # Ejecutar Alembic 0004 NO debe fallar por columnas preexistentes ni duplicados activos.
        alembic_command.upgrade(cfg, "head")

        # Re-ejecutar ensure_defense_session_v2_columns también debe ser idempotente.
        ensure_defense_session_v2_columns(engine)

        with engine.connect() as conn:
            rows = conn.execute(
                text("SELECT id, state, completed_at FROM defense_sessions ORDER BY created_at ASC")
            ).fetchall()
            # Ninguna fila se pierde: la más antigua pasa a COMPLETED y la más reciente sigue activa.
            assert len(rows) == 2
            assert rows[0][0] == "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
            assert rows[0][1] == "COMPLETED"
            assert rows[0][2] is not None
            assert rows[1][0] == "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
            assert rows[1][1] == "AURA_SPEAKING"

        indexes = {idx["name"] for idx in inspect(engine).get_indexes("defense_sessions")}
        assert "uq_defense_sessions_active_v2_doc" in indexes
    finally:
        engine.dispose()
        get_settings.cache_clear()


def test_slow_planning_exceeding_ttl_is_kept_alive_by_heartbeat_and_never_duplicates(
    tmp_path: Path,
) -> None:
    class _SlowPlanner:
        def __init__(self) -> None:
            self.calls = 0
            self._lock = threading.Lock()
            self._inner = HeuristicV2DefensePlannerAdapter()

        def generate_v2_session_plan(self, payload):
            with self._lock:
                self.calls += 1
            time.sleep(0.28)  # 3.5x superior al TTL de 0.08s
            return self._inner.generate_v2_session_plan(payload)

    planner = _SlowPlanner()
    client, container = _make_env(tmp_path, planner, ttl_s=0.08)
    doc_id = _seed_fdc(container)

    results: dict[str, object] = {}

    def _primary():
        results["first"] = client.post(
            "/api/v2/aura/sessions",
            json={"document_id": doc_id},
            headers={"Idempotency-Key": "slow-hb-key"},
        )

    def _challenger():
        time.sleep(0.14)  # Llega después del TTL original (0.08s) mientras la 1ra sigue planificando.
        results["second"] = client.post(
            "/api/v2/aura/sessions",
            json={"document_id": doc_id},
            headers={"Idempotency-Key": "slow-hb-key"},
        )

    t1 = threading.Thread(target=_primary)
    t2 = threading.Thread(target=_challenger)
    t1.start()
    t2.start()
    t1.join(timeout=5.0)
    t2.join(timeout=5.0)

    r1 = results["first"]
    r2 = results["second"]
    assert r1.status_code == 201  # type: ignore[union-attr]
    assert r2.status_code == 200  # type: ignore[union-attr]
    assert planner.calls == 1
    sid_1 = r1.json()["session_id"]  # type: ignore[union-attr]
    sid_2 = r2.json()["session_id"]  # type: ignore[union-attr]
    assert sid_1 == sid_2

    get_resp = client.get(f"/api/v2/aura/sessions/{sid_1}")
    assert get_resp.status_code == 200
    assert get_resp.json()["state"] == "AURA_SPEAKING"
    assert get_resp.json()["total_questions"] == 3

