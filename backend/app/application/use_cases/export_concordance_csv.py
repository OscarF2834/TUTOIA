"""Caso de uso: exportar dataset de concordancia AURA vs. Jurado Humano a CSV."""
import csv
import io

from app.application.dto.validation_dtos import ConcordanceCsvExport
from app.application.use_cases.get_concordance_report import GetConcordanceReportUseCase
from app.domain.entities.fdc_document import FdcType

_CSV_HEADERS = [
    "session_id",
    "fecha_evaluacion",
    "titulo_proyecto",
    "formato_fdc",
    "evaluaciones_humanas",
    "nota_aura",
    "nota_humana",
    "diferencia",
    "veredicto_aura",
    "veredicto_humano",
    "coincidencia_veredicto",
    "aura_pertinencia",
    "aura_coherencia",
    "aura_fundamentacion",
    "aura_metodologia",
    "humano_pertinencia",
    "humano_coherencia",
    "humano_fundamentacion",
    "humano_metodologia",
]


class ExportConcordanceCsvUseCase:
    """Serializa el reporte de concordancia a CSV UTF-8 con BOM para Excel."""

    def __init__(self, get_concordance_uc: GetConcordanceReportUseCase) -> None:
        self._get_concordance_uc = get_concordance_uc

    def execute(self, fdc_type: FdcType | None = None) -> ConcordanceCsvExport:
        report = self._get_concordance_uc.execute(fdc_type=fdc_type)
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(_CSV_HEADERS)

        for pair in report.session_pairs:
            writer.writerow(
                [
                    str(pair.session_id),
                    pair.evaluated_at.isoformat(),
                    pair.project_title,
                    pair.fdc_type.value,
                    pair.human_evaluations_count,
                    f"{pair.aura_score:.2f}",
                    f"{pair.human_score:.2f}",
                    f"{pair.score_diff:.2f}",
                    pair.aura_verdict,
                    pair.human_verdict,
                    "SI" if pair.verdict_agreement else "NO",
                    self._fmt_criterion(pair.aura_criteria, "pertinencia"),
                    self._fmt_criterion(pair.aura_criteria, "coherencia"),
                    self._fmt_criterion(pair.aura_criteria, "fundamentacion"),
                    self._fmt_criterion(pair.aura_criteria, "metodologia"),
                    self._fmt_criterion(pair.human_criteria, "pertinencia"),
                    self._fmt_criterion(pair.human_criteria, "coherencia"),
                    self._fmt_criterion(pair.human_criteria, "fundamentacion"),
                    self._fmt_criterion(pair.human_criteria, "metodologia"),
                ]
            )

        content = buffer.getvalue().encode("utf-8-sig")
        return ConcordanceCsvExport(
            filename="tutoia_concordancia.csv",
            mime_type="text/csv; charset=utf-8",
            content=content,
        )

    @staticmethod
    def _fmt_criterion(criteria: dict[str, float], code: str) -> str:
        val = criteria.get(code)
        return f"{val:.2f}" if val is not None else ""
