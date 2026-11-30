"""Esquemas Pydantic HTTP v1 para el Módulo 3B (Historial, Evaluación Docente y Concordancia)."""
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.application.dto.validation_dtos import DefenseHistoryPage
from app.domain.entities.human_evaluation import (
    ConcordanceReport,
    CriterionConcordance,
    DefenseHistoryItem,
    HumanJuryEvaluation,
    SessionConcordancePair,
)


class RecordHumanEvaluationRequestSchema(BaseModel):
    evaluator_name: str = Field(min_length=2, max_length=150)
    evaluator_role: Literal["JURADO_1", "JURADO_2", "DIRECTOR"]
    criteria_scores: dict[str, float]
    human_verdict: Literal["APROBADO", "APROBADO_CON_OBSERVACIONES", "NO_APROBADO"]
    observations: str = Field(default="", max_length=4000)


class HumanEvaluationResponseSchema(BaseModel):
    id: UUID
    session_id: UUID
    evaluator_name: str
    evaluator_role: str
    criteria_scores: dict[str, float]
    weighted_score: float
    human_verdict: str
    observations: str
    created_at: datetime

    @classmethod
    def from_domain(cls, evaluation: HumanJuryEvaluation) -> "HumanEvaluationResponseSchema":
        return cls(
            id=evaluation.id,
            session_id=evaluation.session_id,
            evaluator_name=evaluation.evaluator_name,
            evaluator_role=evaluation.evaluator_role.value,
            criteria_scores=evaluation.criteria_scores,
            weighted_score=evaluation.weighted_score,
            human_verdict=evaluation.human_verdict.value,
            observations=evaluation.observations,
            created_at=evaluation.created_at,
        )


class DefenseHistoryItemSchema(BaseModel):
    session_id: UUID
    fdc_document_id: UUID
    project_id: UUID
    project_title: str
    authors: list[str]
    academic_program: str
    fdc_type: str
    jury_profile: str
    state: str
    aura_score: float | None = None
    aura_verdict: str | None = None
    has_human_evaluation: bool
    human_evaluations_count: int
    human_average_score: float | None = None
    created_at: datetime
    completed_at: datetime | None = None

    @classmethod
    def from_domain(cls, item: DefenseHistoryItem) -> "DefenseHistoryItemSchema":
        return cls(
            session_id=item.session_id,
            fdc_document_id=item.fdc_document_id,
            project_id=item.project_id,
            project_title=item.project_title,
            authors=item.authors,
            academic_program=item.academic_program,
            fdc_type=item.fdc_type.value,
            jury_profile=item.jury_profile.value,
            state=item.state.value,
            aura_score=item.aura_score,
            aura_verdict=item.aura_verdict,
            has_human_evaluation=item.has_human_evaluation,
            human_evaluations_count=item.human_evaluations_count,
            human_average_score=item.human_average_score,
            created_at=item.created_at,
            completed_at=item.completed_at,
        )


class DefenseHistoryResponseSchema(BaseModel):
    items: list[DefenseHistoryItemSchema]
    total: int
    limit: int
    offset: int

    @classmethod
    def from_page(cls, page: DefenseHistoryPage) -> "DefenseHistoryResponseSchema":
        return cls(
            items=[DefenseHistoryItemSchema.from_domain(item) for item in page.items],
            total=page.total,
            limit=page.limit,
            offset=page.offset,
        )


class CriterionConcordanceSchema(BaseModel):
    code: str
    label: str
    weight: float
    mean_aura_score: float
    mean_human_score: float
    mae: float
    mean_bias: float

    @classmethod
    def from_domain(cls, item: CriterionConcordance) -> "CriterionConcordanceSchema":
        return cls(
            code=item.code,
            label=item.label,
            weight=item.weight,
            mean_aura_score=item.mean_aura_score,
            mean_human_score=item.mean_human_score,
            mae=item.mae,
            mean_bias=item.mean_bias,
        )


class SessionConcordancePairSchema(BaseModel):
    session_id: UUID
    fdc_document_id: UUID
    project_title: str
    fdc_type: str
    evaluated_at: datetime
    human_evaluations_count: int
    aura_score: float
    human_score: float
    score_diff: float
    aura_verdict: str
    human_verdict: str
    verdict_agreement: bool
    aura_criteria: dict[str, float]
    human_criteria: dict[str, float]

    @classmethod
    def from_domain(cls, pair: SessionConcordancePair) -> "SessionConcordancePairSchema":
        return cls(
            session_id=pair.session_id,
            fdc_document_id=pair.fdc_document_id,
            project_title=pair.project_title,
            fdc_type=pair.fdc_type.value,
            evaluated_at=pair.evaluated_at,
            human_evaluations_count=pair.human_evaluations_count,
            aura_score=pair.aura_score,
            human_score=pair.human_score,
            score_diff=pair.score_diff,
            aura_verdict=pair.aura_verdict,
            human_verdict=pair.human_verdict,
            verdict_agreement=pair.verdict_agreement,
            aura_criteria=pair.aura_criteria,
            human_criteria=pair.human_criteria,
        )


class ConcordanceReportResponseSchema(BaseModel):
    paired_sessions_count: int
    mean_aura_score: float | None = None
    mean_human_score: float | None = None
    mae: float | None = None
    rmse: float | None = None
    mean_bias: float | None = None
    pearson_r: float | None = None
    verdict_agreement_rate: float | None = None
    criteria_comparison: list[CriterionConcordanceSchema]
    session_pairs: list[SessionConcordancePairSchema]

    @classmethod
    def from_domain(cls, report: ConcordanceReport) -> "ConcordanceReportResponseSchema":
        return cls(
            paired_sessions_count=report.paired_sessions_count,
            mean_aura_score=report.mean_aura_score,
            mean_human_score=report.mean_human_score,
            mae=report.mae,
            rmse=report.rmse,
            mean_bias=report.mean_bias,
            pearson_r=report.pearson_r,
            verdict_agreement_rate=report.verdict_agreement_rate,
            criteria_comparison=[
                CriterionConcordanceSchema.from_domain(c) for c in report.criteria_comparison
            ],
            session_pairs=[
                SessionConcordancePairSchema.from_domain(p) for p in report.session_pairs
            ],
        )
