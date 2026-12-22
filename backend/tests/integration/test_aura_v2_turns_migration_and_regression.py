"""Pruebas de migración Alembic 0005 y regresión de aislamiento V1 vs V2 (Fase 5.3C)."""
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect

from app.core.container import Container
from app.core.settings import Settings, get_settings
from app.infrastructure.adapters.v2_defense_planner_adapter import HeuristicV2DefensePlannerAdapter
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FakeAiAnalyzer, FDC_125_LINES, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


def test_alembic_0005_upgrade_downgrade_and_v1_regression(tmp_path: Path, monkeypatch) -> None:
    db_file = tmp_path / "alembic_0005.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    get_settings.cache_clear()
    backend_dir = Path(__file__).resolve().parents[2]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))

    try:
        command.upgrade(cfg, "head")
        engine = create_engine(db_url)
        insp = inspect(engine)
        cols = {c["name"] for c in insp.get_columns("defense_turns")}
        assert {"idempotency_key", "ai_fallback_used", "evaluation_model_used"}.issubset(cols)
        idx_names = {i["name"] for i in insp.get_indexes("defense_turns")}
        assert "uq_defense_turns_session_main_question" in idx_names
        sess_cols = {c["name"] for c in insp.get_columns("defense_sessions")}
        assert {
            "evaluating_lock_token",
            "evaluating_lock_heartbeat_at",
            "evaluating_previous_state",
        }.issubset(sess_cols)
        engine.dispose()

        command.downgrade(cfg, "0004")
        engine_prev = create_engine(db_url)
        insp_prev = inspect(engine_prev)
        cols_prev = {c["name"] for c in insp_prev.get_columns("defense_turns")}
        assert not {"idempotency_key", "ai_fallback_used", "evaluation_model_used"} & cols_prev
        idx_prev = {i["name"] for i in insp_prev.get_indexes("defense_turns")}
        assert "uq_defense_turns_session_main_question" not in idx_prev
        sess_cols_prev = {c["name"] for c in insp_prev.get_columns("defense_sessions")}
        assert not {
            "evaluating_lock_token",
            "evaluating_lock_heartbeat_at",
            "evaluating_previous_state",
        } & sess_cols_prev
        engine_prev.dispose()
        command.upgrade(cfg, "head")
    finally:
        get_settings.cache_clear()

    # Regresión V1: 4 preguntas intactas y endpoint V2 rechaza sesión V1 con 404.
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / 'v1_check.db').as_posix()}",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path / "storage",
    )
    container = Container(
        settings=settings,
        analyzer=FakeAiAnalyzer(),
        dialog_adapter=FakeDefenseDialogAdapter(),
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
        v2_tts_adapter=FakeTtsAdapter(),
        v2_session_planner=HeuristicV2DefensePlannerAdapter(),
    )
    container.init_db()
    app = FastAPI()
    register_fdc_module(app, container=container)
    client = TestClient(app)

    upload = client.post("/api/v1/fdc/upload", files={"file": ("fdc.pdf", build_pdf(FDC_125_LINES), "application/pdf")})
    v1_sess = client.post(
        "/api/v1/defense/sessions",
        json={"fdc_document_id": upload.json()["document_id"], "jury_profile": "ESTANDAR_UTS"},
    )
    assert v1_sess.status_code == 201
    assert v1_sess.json()["total_questions"] == 4
    v1_id = v1_sess.json()["session_id"]
    assert client.post(
        f"/api/v2/aura/sessions/{v1_id}/turns",
        json={"question_index": 0, "is_follow_up": False, "transcript_text": "Intento cruzar V1 en V2."},
    ).status_code == 404
