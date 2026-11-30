"""Caso de uso: calcular reporte de concordancia estadística AURA vs. Jurado Humano."""
from app.domain.entities.fdc_document import FdcType
from app.domain.entities.human_evaluation import ConcordanceReport
from app.domain.ports.rubric_provider_port import RubricProviderPort
from app.domain.ports.validation_repository_port import HumanEvaluationRepositoryPort
from app.domain.services.concordance_calculator import ConcordanceCalculator


class GetConcordanceReportUseCase:
    """Obtiene pares evaluados desde persistencia y calcula métricas en dominio puro."""

    def __init__(
        self,
        validation_repo: HumanEvaluationRepositoryPort,
        rubric_provider: RubricProviderPort,
    ) -> None:
        self._validation_repo = validation_repo
        self._rubric_provider = rubric_provider

    def execute(self, fdc_type: FdcType | None = None) -> ConcordanceReport:
        rubric = self._rubric_provider.get_rubric()
        records = self._validation_repo.list_completed_sessions_with_human_evaluations(
            fdc_type=fdc_type,
        )
        return ConcordanceCalculator.calculate(records=records, rubric=rubric)
