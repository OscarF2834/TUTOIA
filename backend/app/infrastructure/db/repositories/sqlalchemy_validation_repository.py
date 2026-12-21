"""Repositorio SQLAlchemy 2.0 para historial, evaluación humana y concordancia (Módulo 3B)."""
from collections import defaultdict
from uuid import UUID

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.domain.entities.defense_enums import DefenseStateStatus, JuryProfile
from app.domain.entities.fdc_document import FdcType
from app.domain.entities.human_evaluation import (
    DefenseHistoryItem,
    EvaluatorRole,
    HumanJuryEvaluation,
    HumanVerdict,
    PairedSessionRecord,
)
from app.infrastructure.db.models.defense_session_model import DefenseSessionModel
from app.infrastructure.db.models.fdc_document_model import FdcDocumentModel
from app.infrastructure.db.models.human_evaluation_model import HumanEvaluationModel
from app.infrastructure.db.models.project_model import ProjectModel


class SqlAlchemyValidationRepository:
    """Implementa HumanEvaluationRepositoryPort sobre SQLAlchemy 2.0."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def add_evaluation(self, evaluation: HumanJuryEvaluation) -> None:
        model = HumanEvaluationModel(
            id=evaluation.id,
            session_id=evaluation.session_id,
            evaluator_name=evaluation.evaluator_name,
            evaluator_role=evaluation.evaluator_role.value,
            criteria_scores=dict(evaluation.criteria_scores),
            weighted_score=evaluation.weighted_score,
            human_verdict=evaluation.human_verdict.value,
            observations=evaluation.observations,
            created_at=evaluation.created_at,
        )
        self._session.add(model)

    def list_evaluations_by_session(self, session_id: UUID) -> list[HumanJuryEvaluation]:
        rows = (
            self._session.query(HumanEvaluationModel)
            .filter(HumanEvaluationModel.session_id == session_id)
            .order_by(HumanEvaluationModel.created_at.asc())
            .all()
        )
        return [self._map_evaluation(row) for row in rows]

    def list_defense_history(
        self,
        *,
        fdc_type: FdcType | None = None,
        state: DefenseStateStatus | None = None,
        q: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[DefenseHistoryItem], int]:
        query = (
            self._session.query(DefenseSessionModel, FdcDocumentModel, ProjectModel)
            .join(FdcDocumentModel, DefenseSessionModel.fdc_document_id == FdcDocumentModel.id)
            .join(ProjectModel, FdcDocumentModel.project_id == ProjectModel.id)
            .filter(DefenseSessionModel.experience_version == "v1")
        )
        if fdc_type is not None:
            query = query.filter(FdcDocumentModel.fdc_type == fdc_type.value)
        if state is not None:
            query = query.filter(DefenseSessionModel.state == state.value)
        query = query.order_by(DefenseSessionModel.created_at.desc())

        clean_q = (q or "").strip().lower()
        if clean_q:
            all_rows = query.all()
            filtered = [
                row
                for row in all_rows
                if self._matches_text_query(project=row[2], query_text=clean_q)
            ]
            total = len(filtered)
            paged_rows = filtered[offset : offset + limit]
        else:
            total = query.count()
            paged_rows = query.offset(offset).limit(limit).all()

        session_ids = [row[0].id for row in paged_rows]
        eval_stats = self._fetch_human_stats(session_ids)

        items: list[DefenseHistoryItem] = []
        for def_model, doc_model, proj_model in paged_rows:
            summary = def_model.final_summary or {}
            aura_verdict = summary.get("verdict") if isinstance(summary, dict) else None
            count, avg_score = eval_stats.get(def_model.id, (0, None))
            authors = [
                str(author.get("full_name", "")).strip()
                for author in (proj_model.authors or [])
                if str(author.get("full_name", "")).strip()
            ]
            items.append(
                DefenseHistoryItem(
                    session_id=def_model.id,
                    fdc_document_id=doc_model.id,
                    project_id=proj_model.id,
                    project_title=proj_model.title,
                    authors=authors,
                    academic_program=proj_model.academic_program,
                    fdc_type=FdcType(doc_model.fdc_type),
                    jury_profile=JuryProfile(def_model.jury_profile),
                    state=DefenseStateStatus(def_model.state),
                    aura_score=def_model.overall_score,
                    aura_verdict=str(aura_verdict) if aura_verdict else None,
                    has_human_evaluation=count > 0,
                    human_evaluations_count=count,
                    human_average_score=round(float(avg_score), 2) if avg_score is not None else None,
                    created_at=def_model.created_at,
                    completed_at=def_model.completed_at,
                )
            )
        return items, total

    def list_completed_sessions_with_human_evaluations(
        self,
        *,
        fdc_type: FdcType | None = None,
    ) -> list[PairedSessionRecord]:
        query = (
            self._session.query(DefenseSessionModel, FdcDocumentModel, ProjectModel)
            .join(FdcDocumentModel, DefenseSessionModel.fdc_document_id == FdcDocumentModel.id)
            .join(ProjectModel, FdcDocumentModel.project_id == ProjectModel.id)
            .filter(DefenseSessionModel.state == DefenseStateStatus.COMPLETED.value)
            .filter(DefenseSessionModel.overall_score.isnot(None))
        )
        if fdc_type is not None:
            query = query.filter(FdcDocumentModel.fdc_type == fdc_type.value)

        session_rows = query.order_by(
            DefenseSessionModel.completed_at.desc(),
            DefenseSessionModel.created_at.desc(),
        ).all()
        if not session_rows:
            return []

        session_ids = [row[0].id for row in session_rows]
        eval_rows = (
            self._session.query(HumanEvaluationModel)
            .filter(HumanEvaluationModel.session_id.in_(session_ids))
            .order_by(HumanEvaluationModel.created_at.asc())
            .all()
        )
        evals_by_session: dict[UUID, list[HumanJuryEvaluation]] = defaultdict(list)
        for ev in eval_rows:
            evals_by_session[ev.session_id].append(self._map_evaluation(ev))

        records: list[PairedSessionRecord] = []
        for def_model, doc_model, proj_model in session_rows:
            human_evals = evals_by_session.get(def_model.id)
            if not human_evals:
                continue
            summary = def_model.final_summary or {}
            aura_verdict = summary.get("verdict") if isinstance(summary, dict) else None
            raw_criteria = summary.get("criteria_averages", {}) if isinstance(summary, dict) else {}
            aura_criteria = {str(k): float(v) for k, v in raw_criteria.items()}
            records.append(
                PairedSessionRecord(
                    session_id=def_model.id,
                    fdc_document_id=doc_model.id,
                    project_title=proj_model.title,
                    fdc_type=FdcType(doc_model.fdc_type),
                    state=DefenseStateStatus(def_model.state),
                    evaluated_at=def_model.completed_at or def_model.created_at,
                    aura_score=def_model.overall_score,
                    aura_verdict=str(aura_verdict) if aura_verdict else None,
                    aura_criteria=aura_criteria,
                    human_evaluations=human_evals,
                )
            )
        return records

    def _fetch_human_stats(self, session_ids: list[UUID]) -> dict[UUID, tuple[int, float | None]]:
        if not session_ids:
            return {}
        rows = (
            self._session.query(
                HumanEvaluationModel.session_id,
                func.count(HumanEvaluationModel.id),
                func.avg(HumanEvaluationModel.weighted_score),
            )
            .filter(HumanEvaluationModel.session_id.in_(session_ids))
            .group_by(HumanEvaluationModel.session_id)
            .all()
        )
        return {sid: (int(cnt), float(avg) if avg is not None else None) for sid, cnt, avg in rows}

    @staticmethod
    def _matches_text_query(project: ProjectModel, query_text: str) -> bool:
        if query_text in project.title.lower():
            return True
        for author in project.authors or []:
            full_name = str(author.get("full_name", "")).lower()
            if query_text in full_name:
                return True
        return False

    @staticmethod
    def _map_evaluation(model: HumanEvaluationModel) -> HumanJuryEvaluation:
        return HumanJuryEvaluation(
            id=model.id,
            session_id=model.session_id,
            evaluator_name=model.evaluator_name,
            evaluator_role=EvaluatorRole(model.evaluator_role),
            criteria_scores={str(k): float(v) for k, v in model.criteria_scores.items()},
            weighted_score=float(model.weighted_score),
            human_verdict=HumanVerdict(model.human_verdict),
            observations=model.observations or "",
            created_at=model.created_at,
        )
