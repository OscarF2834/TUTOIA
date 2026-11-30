"""Pruebas de integración HTTP para /api/v1/validation/* (Módulo 3B)."""
import csv
import io
from uuid import uuid4

from fastapi.testclient import TestClient

from app.core.container import Container
from app.domain.events.validation_events import HumanEvaluationRecordedEvent
from tests.conftest import FDC_124_LINES, FDC_125_LINES, build_pdf


def _upload_fdc(client: TestClient, fdc_type: str, filename: str) -> str:
    lines = FDC_125_LINES if fdc_type == "FDC_125" else FDC_124_LINES
    resp = client.post(
        "/api/v1/fdc/upload",
        files={"file": (filename, build_pdf(lines), "application/pdf")},
        data={"fdc_type": fdc_type},
    )
    assert resp.status_code == 201
    return resp.json()["document_id"]


def _create_session(client: TestClient, doc_id: str) -> str:
    resp = client.post(
        "/api/v1/defense/sessions",
        json={"fdc_document_id": doc_id, "jury_profile": "ESTANDAR_UTS"},
    )
    assert resp.status_code == 201
    return resp.json()["session_id"]


def _complete_session(client: TestClient, sid: str) -> dict:
    last_body: dict = {}
    for _ in range(4):
        turn_resp = client.post(
            f"/api/v1/defense/sessions/{sid}/turns/text",
            json={"text": "Explicamos los referentes teóricos, el método y los resultados obtenidos en las UTS."},
        )
        assert turn_resp.status_code == 200
        last_body = turn_resp.json()
    assert last_body["is_completed"] is True
    return last_body


def test_human_evaluation_guards_and_creation(client: TestClient, container: Container) -> None:
    recorded: list[HumanEvaluationRecordedEvent] = []
    container.event_bus.subscribe(HumanEvaluationRecordedEvent, recorded.append)

    doc_id = _upload_fdc(client, "FDC_125", "tesis_125.pdf")
    sid = _create_session(client, doc_id)

    payload = {
        "evaluator_name": "Dra. Laura Mendoza",
        "evaluator_role": "JURADO_1",
        "criteria_scores": {
            "pertinencia": 4.0,
            "coherencia": 4.0,
            "fundamentacion": 4.0,
            "metodologia": 4.0,
        },
        "human_verdict": "APROBADO",
        "observations": "Sustentación clara y coherente.",
    }

    not_completed = client.post(f"/api/v1/validation/sessions/{sid}/human-evaluations", json=payload)
    assert not_completed.status_code == 409
    assert not_completed.json()["code"] == "DEFENSE_SESSION_NOT_COMPLETED"

    missing = client.post(f"/api/v1/validation/sessions/{uuid4()}/human-evaluations", json=payload)
    assert missing.status_code == 404

    _complete_session(client, sid)

    invalid_range = dict(payload)
    invalid_range["criteria_scores"] = {
        "pertinencia": 5.5,
        "coherencia": 4.0,
        "fundamentacion": 4.0,
        "metodologia": 4.0,
    }
    bad_score = client.post(f"/api/v1/validation/sessions/{sid}/human-evaluations", json=invalid_range)
    assert bad_score.status_code == 422
    assert bad_score.json()["code"] == "VALIDATION_INVALID_HUMAN_EVALUATION"

    created = client.post(f"/api/v1/validation/sessions/{sid}/human-evaluations", json=payload)
    assert created.status_code == 201
    body = created.json()
    assert body["weighted_score"] == 4.0
    assert body["human_verdict"] == "APROBADO"
    assert len(recorded) == 1
    assert recorded[0].session_id == body["session_id"] or str(recorded[0].session_id) == sid

    listed = client.get(f"/api/v1/validation/sessions/{sid}/human-evaluations")
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert listed.json()[0]["evaluator_name"] == "Dra. Laura Mendoza"

    missing_list = client.get(f"/api/v1/validation/sessions/{uuid4()}/human-evaluations")
    assert missing_list.status_code == 404


def test_history_filtering_concordance_and_csv_export(client: TestClient) -> None:
    doc_125 = _upload_fdc(client, "FDC_125", "informe_125.pdf")
    sid_125 = _create_session(client, doc_125)
    completed_125 = _complete_session(client, sid_125)

    doc_124 = _upload_fdc(client, "FDC_124", "propuesta_124.pdf")
    sid_124 = _create_session(client, doc_124)

    for role, name, score in [("JURADO_1", "Prof. Carlos Ruiz", 4.0), ("JURADO_2", "Prof. Marta Díaz", 5.0)]:
        resp = client.post(
            f"/api/v1/validation/sessions/{sid_125}/human-evaluations",
            json={
                "evaluator_name": name,
                "evaluator_role": role,
                "criteria_scores": {
                    "pertinencia": score,
                    "coherencia": score,
                    "fundamentacion": score,
                    "metodologia": score,
                },
                "human_verdict": "APROBADO",
                "observations": "Buen dominio.",
            },
        )
        assert resp.status_code == 201

    hist_all = client.get("/api/v1/validation/history")
    assert hist_all.status_code == 200
    data_all = hist_all.json()
    assert data_all["total"] == 2
    assert data_all["items"][0]["session_id"] == sid_124

    hist_125 = client.get("/api/v1/validation/history?fdc_type=FDC_125&state=COMPLETED&q=Ana")
    assert hist_125.status_code == 200
    items_125 = hist_125.json()["items"]
    assert len(items_125) == 1
    assert items_125[0]["session_id"] == sid_125
    assert items_125[0]["has_human_evaluation"] is True
    assert items_125[0]["human_evaluations_count"] == 2
    assert items_125[0]["human_average_score"] == 4.5

    concordance = client.get("/api/v1/validation/concordance")
    assert concordance.status_code == 200
    conc_body = concordance.json()
    assert conc_body["paired_sessions_count"] == 1
    assert conc_body["mean_human_score"] == 4.5
    assert conc_body["mean_aura_score"] == round(completed_125["overall_score"], 2)
    assert conc_body["pearson_r"] is None
    assert len(conc_body["criteria_comparison"]) == 4

    concordance_124 = client.get("/api/v1/validation/concordance?fdc_type=FDC_124")
    assert concordance_124.status_code == 200
    assert concordance_124.json()["paired_sessions_count"] == 0

    csv_resp = client.get("/api/v1/validation/concordance/export.csv")
    assert csv_resp.status_code == 200
    assert csv_resp.headers["content-type"].startswith("text/csv")
    assert 'filename="tutoia_concordancia.csv"' in csv_resp.headers["content-disposition"]
    assert csv_resp.content.startswith(b"\xef\xbb\xbf")

    rows = list(csv.reader(io.StringIO(csv_resp.content.decode("utf-8-sig"))))
    assert len(rows) == 2
    assert rows[0][0] == "session_id"
    assert rows[1][0] == sid_125
    assert rows[1][4] == "2"
    assert rows[1][6] == "4.50"
