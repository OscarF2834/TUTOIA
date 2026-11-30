"""Router HTTP v1 para Módulo 3B (Historial, Evaluación Docente y Concordancia)."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from app.application.dto.validation_dtos import (
    ListDefenseHistoryQuery,
    RecordHumanEvaluationCommand,
)
from app.application.facades.validation_history_facade import ValidationHistoryFacade
from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.entities.fdc_document import FdcType
from app.domain.entities.human_evaluation import EvaluatorRole, HumanVerdict
from app.presentation.api.dependencies import get_validation_facade
from app.presentation.api.v1.schemas.fdc_http_schemas import ErrorResponseSchema
from app.presentation.api.v1.schemas.validation_http_schemas import (
    ConcordanceReportResponseSchema,
    DefenseHistoryResponseSchema,
    HumanEvaluationResponseSchema,
    RecordHumanEvaluationRequestSchema,
)

router = APIRouter(prefix="/validation", tags=["Módulo 3B · Validación y Concordancia"])

_VALIDATION_ERRORS = {
    404: {"model": ErrorResponseSchema, "description": "Sesión de sustentación no encontrada."},
    409: {"model": ErrorResponseSchema, "description": "La sesión aún no está completada."},
    422: {"model": ErrorResponseSchema, "description": "Datos o puntajes de evaluación inválidos."},
}


@router.get(
    "/history",
    response_model=DefenseHistoryResponseSchema,
    summary="Listar historial de sustentaciones y estado de validación docente",
)
def list_defense_history(
    fdc_type: Literal["FDC_124", "FDC_125"] | None = Query(default=None),
    state: Literal[
        "PREPARING",
        "AURA_SPEAKING",
        "LISTENING_STUDENT",
        "EVALUATING_TURN",
        "COMPLETED",
    ] | None = Query(default=None),
    q: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    facade: ValidationHistoryFacade = Depends(get_validation_facade),
) -> DefenseHistoryResponseSchema:
    query = ListDefenseHistoryQuery(
        fdc_type=FdcType(fdc_type) if fdc_type else None,
        state=DefenseStateStatus(state) if state else None,
        q=q,
        limit=limit,
        offset=offset,
    )
    page = facade.list_history(query)
    return DefenseHistoryResponseSchema.from_page(page)


@router.get(
    "/sessions/{session_id}/human-evaluations",
    response_model=list[HumanEvaluationResponseSchema],
    responses={404: _VALIDATION_ERRORS[404]},
    summary="Consultar evaluaciones humanas registradas para una sustentación",
)
def list_human_evaluations(
    session_id: UUID,
    facade: ValidationHistoryFacade = Depends(get_validation_facade),
) -> list[HumanEvaluationResponseSchema]:
    evaluations = facade.list_human_evaluations(session_id)
    return [HumanEvaluationResponseSchema.from_domain(ev) for ev in evaluations]


@router.post(
    "/sessions/{session_id}/human-evaluations",
    response_model=HumanEvaluationResponseSchema,
    status_code=201,
    responses=_VALIDATION_ERRORS,
    summary="Registrar evaluación paralela de jurado humano (Human-in-the-Loop)",
)
def record_human_evaluation(
    session_id: UUID,
    payload: RecordHumanEvaluationRequestSchema,
    facade: ValidationHistoryFacade = Depends(get_validation_facade),
) -> HumanEvaluationResponseSchema:
    cmd = RecordHumanEvaluationCommand(
        session_id=session_id,
        evaluator_name=payload.evaluator_name,
        evaluator_role=EvaluatorRole(payload.evaluator_role),
        criteria_scores=payload.criteria_scores,
        human_verdict=HumanVerdict(payload.human_verdict),
        observations=payload.observations,
    )
    evaluation = facade.record_human_evaluation(cmd)
    return HumanEvaluationResponseSchema.from_domain(evaluation)


@router.get(
    "/concordance",
    response_model=ConcordanceReportResponseSchema,
    summary="Obtener métricas estadísticas de concordancia AURA vs. Jurado Humano",
)
def get_concordance_report(
    fdc_type: Literal["FDC_124", "FDC_125"] | None = Query(default=None),
    facade: ValidationHistoryFacade = Depends(get_validation_facade),
) -> ConcordanceReportResponseSchema:
    report = facade.get_concordance(fdc_type=FdcType(fdc_type) if fdc_type else None)
    return ConcordanceReportResponseSchema.from_domain(report)


@router.get(
    "/concordance/export.csv",
    summary="Exportar dataset pareado de concordancia en CSV UTF-8 con BOM",
)
def export_concordance_csv(
    fdc_type: Literal["FDC_124", "FDC_125"] | None = Query(default=None),
    facade: ValidationHistoryFacade = Depends(get_validation_facade),
) -> Response:
    exported = facade.export_concordance_csv(fdc_type=FdcType(fdc_type) if fdc_type else None)
    return Response(
        content=exported.content,
        media_type=exported.mime_type,
        headers={
            "Content-Disposition": f'attachment; filename="{exported.filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )
