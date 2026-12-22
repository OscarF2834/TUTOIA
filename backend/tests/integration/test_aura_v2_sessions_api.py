"""Pruebas de integración HTTP, persistencia, idempotencia y aislamiento para sesiones V2."""
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from app.application.dto.fdc_ingestion_dto import FdcUploadCommand
from app.core.container import Container
from app.core.settings import Settings
from app.domain.entities.fdc_document import FdcType
from app.infrastructure.adapters.v2_defense_planner_adapter import (
    HeuristicV2DefensePlannerAdapter,
)
from app.infrastructure.db.repositories.sqlalchemy_defense_repository import (
    SqlAlchemyDefenseRepository,
)
from app.infrastructure.db.schema_migrations import ensure_defense_session_v2_columns
from app.presentation.app_factory import register_fdc_module
from tests.conftest import FDC_124_LINES, FDC_125_LINES, FakeAiAnalyzer, build_pdf
from tests.defense_fakes import FakeDefenseDialogAdapter, FakeSttAdapter, FakeTtsAdapter


class _CountingV2Planner:
    def __init__(self) -> None:
        self.calls = 0
        self._inner = HeuristicV2DefensePlannerAdapter()

    def generate_v2_session_plan(self, payload):
        self.calls += 1
        return self._inner.generate_v2_session_plan(payload)


def _make_v2_test_env(
    tmp_path: Path,
    planner: _CountingV2Planner | None = None,
) -> tuple[TestClient, Container, FakeAiAnalyzer, _CountingV2Planner]:
    analyzer = FakeAiAnalyzer()
    counting_planner = planner or _CountingV2Planner()
    settings = Settings(
        _env_file=None,
        DATABASE_URL=f"sqlite:///{(tmp_path / 'v2_sessions.db').as_posix()}",
        DB_AUTO_CREATE=True,
        GEMINI_API_KEY="",
        FDC_STORAGE_DIR=tmp_path,
        V2_MAX_FOLLOW_UPS_PER_QUESTION=2,
    )
    container = Container(
        settings=settings,
        analyzer=analyzer,
        dialog_adapter=FakeDefenseDialogAdapter(),
        tts_adapter=FakeTtsAdapter(),
        stt_adapter=FakeSttAdapter(),
        v2_tts_adapter=FakeTtsAdapter(),
        v2_session_planner=counting_planner,
    )
    app = FastAPI()
    register_fdc_module(app, container=container)
    return TestClient(app), container, analyzer, counting_planner


def _seed_fdc_document(container: Container, fdc_type: FdcType) -> str:
    lines = FDC_125_LINES if fdc_type == FdcType.FDC_125 else FDC_124_LINES
    pdf_bytes = build_pdf(lines)
    with container.session_factory() as db:
        result = container.fdc_facade(db).upload(
            FdcUploadCommand(
                filename="informe_final.pdf" if fdc_type == FdcType.FDC_125 else "propuesta.pdf",
                content=pdf_bytes,
                fdc_type=fdc_type,
            )
        )
        return str(result.document.id)


def test_create_and_get_v2_session_reuses_fdc_without_reanalysis(tmp_path: Path) -> None:
    client, container, analyzer, planner = _make_v2_test_env(tmp_path)
    doc_id = _seed_fdc_document(container, FdcType.FDC_125)
    initial_analysis_calls = len(analyzer.analyze_calls)
    assert initial_analysis_calls == 1

    create_resp = client.post(
        "/api/v2/aura/sessions",
        json={"document_id": doc_id, "jury_profile": "ESTANDAR_UTS", "max_follow_ups_per_question": 2},
        headers={"Idempotency-Key": "confirm-req-001"},
    )
    assert create_resp.status_code == 201
    data = create_resp.json()

    # No repite ingesta ni análisis del F-DC-125 y planifica una sola vez.
    assert len(analyzer.analyze_calls) == initial_analysis_calls
    assert planner.calls == 1

    # Estado inicial, versión, 3 preguntas, límite configurable y 4 criterios UTS.
    assert data["document_id"] == doc_id
    assert data["experience_version"] == "v2"
    assert data["state"] == "AURA_SPEAKING"
    assert data["current_question_index"] == 0
    assert data["total_questions"] == 3
    assert data["max_follow_ups_per_question"] == 2
    assert data["idempotent_reused"] is False
    assert data["active_question"]["index"] == 0
    assert data["active_question"]["thematic_axis"] == "PROBLEMA_Y_FUNDAMENTACION"
    assert data["active_question"]["is_follow_up"] is False
    assert len(data["evaluation_criteria"]) == 4
    assert {c["code"] for c in data["evaluation_criteria"]} == {
        "pertinencia",
        "coherencia",
        "fundamentacion",
        "metodologia",
    }

    # Privacidad del contrato público: no expone preguntas futuras ni criterios internos.
    assert "planned_questions" not in data
    assert "evaluation_focus" not in data["active_question"]

    # Persistencia real en BD (3 preguntas guardadas + metadatos V2).
    with container.session_factory() as db:
        persisted = SqlAlchemyDefenseRepository(db).get_session(uuid4())
        assert persisted is None
        repo_session = SqlAlchemyDefenseRepository(db).get_session(
            __import__("uuid").UUID(data["session_id"])
        )
        assert repo_session is not None
        assert repo_session.experience_version == "v2"
        assert repo_session.max_follow_ups_per_question == 2
        assert len(repo_session.planned_questions) == 3

    # GET recupera la misma sesión V2 sin exponer preguntas futuras.
    get_resp = client.get(f"/api/v2/aura/sessions/{data['session_id']}")
    assert get_resp.status_code == 200
    fetched = get_resp.json()
    assert fetched["session_id"] == data["session_id"]
    assert fetched["state"] == "AURA_SPEAKING"
    assert fetched["total_questions"] == 3
    assert "planned_questions" not in fetched


def test_v2_session_idempotency_prevents_duplicates_and_conflicts(tmp_path: Path) -> None:
    client, container, _analyzer, planner = _make_v2_test_env(tmp_path)
    doc_1 = _seed_fdc_document(container, FdcType.FDC_125)
    doc_2 = _seed_fdc_document(container, FdcType.FDC_125)

    first = client.post(
        "/api/v2/aura/sessions",
        json={"document_id": doc_1},
        headers={"Idempotency-Key": "retry-key-abc"},
    )
    assert first.status_code == 201
    session_id = first.json()["session_id"]
    assert planner.calls == 1

    # Reintento con la misma Idempotency-Key -> 200, misma sesión, sin llamar de nuevo al planificador.
    retry_same_key = client.post(
        "/api/v2/aura/sessions",
        json={"document_id": doc_1},
        headers={"Idempotency-Key": "retry-key-abc"},
    )
    assert retry_same_key.status_code == 200
    assert retry_same_key.json()["session_id"] == session_id
    assert retry_same_key.json()["idempotent_reused"] is True
    assert planner.calls == 1

    # Reintento sin Idempotency-Key sobre mismo documento con sesión activa -> reutiliza sesión activa.
    retry_no_key = client.post("/api/v2/aura/sessions", json={"document_id": doc_1})
    assert retry_no_key.status_code == 200
    assert retry_no_key.json()["session_id"] == session_id
    assert retry_no_key.json()["idempotent_reused"] is True
    assert planner.calls == 1

    # Misma Idempotency-Key con otro documento -> 409 Conflict.
    conflict = client.post(
        "/api/v2/aura/sessions",
        json={"document_id": doc_2},
        headers={"Idempotency-Key": "retry-key-abc"},
    )
    assert conflict.status_code == 409


def test_v2_rejects_invalid_documents_and_isolates_v1_sessions(tmp_path: Path) -> None:
    client, container, _analyzer, _planner = _make_v2_test_env(tmp_path)

    # Documento inexistente -> 404.
    missing = client.post("/api/v2/aura/sessions", json={"document_id": str(uuid4())})
    assert missing.status_code == 404

    # Documento F-DC-124 rechazado en V2 (422), pero aceptado intacto en V1 con 4 preguntas.
    doc_124 = _seed_fdc_document(container, FdcType.FDC_124)
    v2_reject = client.post("/api/v2/aura/sessions", json={"document_id": doc_124})
    assert v2_reject.status_code == 422

    v1_resp = client.post(
        "/api/v1/defense/sessions",
        json={"fdc_document_id": doc_124, "jury_profile": "ESTANDAR_UTS"},
    )
    assert v1_resp.status_code == 201
    v1_data = v1_resp.json()
    assert v1_data["total_questions"] == 4
    assert len(v1_data["planned_questions"]) == 4

    # Aislamiento estricto: GET V2 sobre sesión V1 devuelve 404.
    v2_get_v1 = client.get(f"/api/v2/aura/sessions/{v1_data['session_id']}")
    assert v2_get_v1.status_code == 404

    # TTS V2 autorizado por session_id rechaza sesión V1 y sesiones inexistentes (404).
    assert client.post(f"/api/v2/aura/sessions/{v1_data['session_id']}/speech").status_code == 404
    assert client.post(f"/api/v2/aura/sessions/{uuid4()}/speech").status_code == 404


def test_v2_session_speech_synthesizes_db_active_question_and_handles_provider_error(
    tmp_path: Path,
) -> None:
    client, container, _analyzer, _planner = _make_v2_test_env(tmp_path)
    doc_id = _seed_fdc_document(container, FdcType.FDC_125)
    created = client.post("/api/v2/aura/sessions", json={"document_id": doc_id}).json()
    session_id = created["session_id"]

    speech_resp = client.post(f"/api/v2/aura/sessions/{session_id}/speech")
    assert speech_resp.status_code == 200
    assert speech_resp.headers["x-tutoia-v2-script-id"] == "SESSION_Q1"
    assert speech_resp.headers["x-tutoia-tts-model"]
    assert speech_resp.headers["cache-control"] == "no-store"
    assert len(speech_resp.content) > 0

    # Fallo del proveedor TTS debe devolver 502 con cabecera de respaldo Web Speech.
    from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError

    class _FailingTts:
        def synthesize(self, _text: str):
            raise AiProviderUnavailableError("edge down")

    container.v2_tts_adapter = _FailingTts()
    fail_resp = client.post(f"/api/v2/aura/sessions/{session_id}/speech")
    assert fail_resp.status_code == 502
    assert fail_resp.headers.get("x-tutoia-speech-fallback") == "browser_speech_synthesis"


def test_v2_session_speech_rejects_completed_and_overlong_questions_without_truncation(
    tmp_path: Path,
) -> None:
    from dataclasses import replace
    from datetime import datetime, timezone
    from uuid import UUID
    from app.domain.entities.defense_enums import Verdict
    from app.domain.entities.defense_session import FinalDefenseSummary

    client, container, _analyzer, _planner = _make_v2_test_env(tmp_path)
    doc_id = _seed_fdc_document(container, FdcType.FDC_125)
    session_id = client.post("/api/v2/aura/sessions", json={"document_id": doc_id}).json()["session_id"]

    # Pregunta activa > 900 caracteres -> 422 (sin truncamiento silencioso).
    with container.session_factory() as db:
        repo = SqlAlchemyDefenseRepository(db)
        session = repo.get_session(UUID(session_id))
        assert session is not None
        session.planned_questions[0] = replace(
            session.planned_questions[0],
            question_text="¿" + ("explicación académica detallada " * 40) + "?",
        )
        repo.update_session(session)
        db.commit()

    too_long = client.post(f"/api/v2/aura/sessions/{session_id}/speech")
    assert too_long.status_code == 422

    # Sesión COMPLETED -> 409 Conflict.
    with container.session_factory() as db:
        repo = SqlAlchemyDefenseRepository(db)
        session = repo.get_session(UUID(session_id))
        assert session is not None
        session.planned_questions[0] = replace(session.planned_questions[0], question_text="¿Pregunta corta válida?")
        session.mark_speech_delivered()
        session.begin_turn_evaluation()
        session.complete(
            4.2,
            FinalDefenseSummary(
                verdict=Verdict.APROBADO,
                criteria_averages={"pertinencia": 4.2},
                strengths=["Claro"],
                improvements=["Ninguna"],
                closing_message="Felicitaciones.",
                human_in_the_loop_notice="Aviso.",
            ),
            datetime.now(timezone.utc),
        )
        repo.update_session(session)
        db.commit()

    completed_resp = client.post(f"/api/v2/aura/sessions/{session_id}/speech")
    assert completed_resp.status_code == 409


def test_incremental_migration_adds_v2_columns_to_legacy_sqlite(tmp_path: Path) -> None:
    db_path = tmp_path / "legacy.db"
    engine = create_engine(f"sqlite:///{db_path.as_posix()}")
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE defense_sessions (
                    id VARCHAR(36) PRIMARY KEY,
                    fdc_document_id VARCHAR(36) NOT NULL,
                    jury_profile VARCHAR(40) NOT NULL,
                    state VARCHAR(30) NOT NULL,
                    current_question_index INTEGER NOT NULL DEFAULT 0,
                    planned_questions TEXT NOT NULL,
                    custom_vocabulary TEXT NOT NULL,
                    overall_score FLOAT,
                    final_summary TEXT,
                    created_at DATETIME NOT NULL,
                    completed_at DATETIME
                )
                """
            )
        )
        conn.execute(
            text(
                """
                INSERT INTO defense_sessions
                (id, fdc_document_id, jury_profile, state, current_question_index, planned_questions, custom_vocabulary, created_at)
                VALUES ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002',
                        'ESTANDAR_UTS', 'AURA_SPEAKING', 0, '[]', '[]', '2026-01-01T00:00:00')
                """
            )
        )

    # Idempotente: ejecutar dos veces no falla y preserva fila V1 existente.
    ensure_defense_session_v2_columns(engine)
    ensure_defense_session_v2_columns(engine)

    cols = {c["name"] for c in inspect(engine).get_columns("defense_sessions")}
    assert {"experience_version", "max_follow_ups_per_question", "idempotency_key"} <= cols
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT experience_version, max_follow_ups_per_question FROM defense_sessions")
        ).fetchone()
        assert row == ("v1", 1)
    engine.dispose()
