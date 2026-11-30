"""Facade de aplicación para el Módulo 3B (Historial, Evaluación Docente y Concordancia)."""
from uuid import UUID

from app.application.dto.validation_dtos import (
    ConcordanceCsvExport,
    DefenseHistoryPage,
    ListDefenseHistoryQuery,
    RecordHumanEvaluationCommand,
)
from app.application.use_cases.export_concordance_csv import ExportConcordanceCsvUseCase
from app.application.use_cases.get_concordance_report import GetConcordanceReportUseCase
from app.application.use_cases.list_defense_history import ListDefenseHistoryUseCase
from app.application.use_cases.record_human_evaluation import RecordHumanEvaluationUseCase
from app.domain.entities.fdc_document import FdcType
from app.domain.entities.human_evaluation import ConcordanceReport, HumanJuryEvaluation


class ValidationHistoryFacade:
    """Fachada única del Módulo 3B consumida por validation_router.py."""

    def __init__(
        self,
        list_history_uc: ListDefenseHistoryUseCase,
        record_eval_uc: RecordHumanEvaluationUseCase,
        get_concordance_uc: GetConcordanceReportUseCase,
        export_csv_uc: ExportConcordanceCsvUseCase,
    ) -> None:
        self._list_history_uc = list_history_uc
        self._record_eval_uc = record_eval_uc
        self._get_concordance_uc = get_concordance_uc
        self._export_csv_uc = export_csv_uc

    def list_history(self, query: ListDefenseHistoryQuery) -> DefenseHistoryPage:
        return self._list_history_uc.execute(query)

    def list_human_evaluations(self, session_id: UUID) -> list[HumanJuryEvaluation]:
        return self._list_history_uc.list_session_evaluations(session_id)

    def record_human_evaluation(
        self,
        cmd: RecordHumanEvaluationCommand,
    ) -> HumanJuryEvaluation:
        return self._record_eval_uc.execute(cmd)

    def get_concordance(self, fdc_type: FdcType | None = None) -> ConcordanceReport:
        return self._get_concordance_uc.execute(fdc_type=fdc_type)

    def export_concordance_csv(self, fdc_type: FdcType | None = None) -> ConcordanceCsvExport:
        return self._export_csv_uc.execute(fdc_type=fdc_type)
