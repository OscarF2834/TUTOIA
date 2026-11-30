import { BarChart3, Download, Scale, Sparkles } from "lucide-react";
import type { ConcordanceReport } from "@/domain/models/validation";
import { formatAcademicDate, resolveVerdictBadge } from "@/domain/rules/validationRules";
import { Badge, Button, Card, ProgressBar } from "@/presentation/components/ui";

export interface ConcordanceMetricsPanelProps {
  report: ConcordanceReport | null;
  isLoading: boolean;
  isExportingCsv: boolean;
  onExportCsv: () => void;
  onGoToHistory: () => void;
}

function formatSigned(value: number | null, digits = 3): string {
  if (value === null) return "—";
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(digits)}`;
}

export function ConcordanceMetricsPanel({
  report,
  isLoading,
  isExportingCsv,
  onExportCsv,
  onGoToHistory,
}: ConcordanceMetricsPanelProps) {
  if (isLoading && !report) {
    return (
      <Card title="Calculando métricas de concordancia estadística">
        <p className="text-sm text-slate-600">
          Procesando sesiones emparejadas entre AURA y el jurado docente…
        </p>
      </Card>
    );
  }

  if (!report || report.pairedSessionsCount === 0) {
    return (
      <Card
        title="Sin sesiones validadas por jurado docente todavía"
        subtitle="Para calcular Pearson r, MAE, sesgo y acuerdo de veredicto se requiere al menos una sustentación finalizada con evaluación humana."
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            <Scale className="mt-0.5 h-5 w-5 shrink-0 text-sky-700" aria-hidden="true" />
            <p>
              Ingresa a la pestaña <strong>Historial de Sustentaciones</strong>, selecciona una
              sesión en estado <strong>Finalizada</strong> y pulsa{" "}
              <strong>Evaluar (Docente)</strong> para registrar la primera calificación paralela.
            </p>
          </div>
          <Button type="button" variant="primary" size="md" onClick={onGoToHistory}>
            Ir al Historial para evaluar una sesión
          </Button>
        </div>
      </Card>
    );
  }

  const kpis = [
    {
      label: "Sesiones validadas (n)",
      value: String(report.pairedSessionsCount),
      hint: `Media AURA ${report.meanAuraScore?.toFixed(2) ?? "—"} vs. Docente ${report.meanHumanScore?.toFixed(2) ?? "—"}`,
    },
    {
      label: "Correlación de Pearson (r)",
      value: report.pearsonR !== null ? report.pearsonR.toFixed(3) : "Requiere ≥ 2 sesiones",
      hint:
        report.pearsonR !== null
          ? "Alineación lineal de notas"
          : "Mínimo 2 sesiones con varianza > 0",
    },
    {
      label: "Error Absoluto Medio (MAE)",
      value: report.mae !== null ? `${report.mae.toFixed(3)} pts` : "—",
      hint: `RMSE: ${report.rmse !== null ? report.rmse.toFixed(3) : "—"} pts`,
    },
    {
      label: "Sesgo promedio (AURA − Docente)",
      value: `${formatSigned(report.meanBias)} pts`,
      hint:
        report.meanBias !== null && report.meanBias > 0
          ? "AURA puntúa ligeramente más alto"
          : report.meanBias !== null && report.meanBias < 0
            ? "AURA puntúa ligeramente más estricto"
            : "Sin sesgo sistemático",
    },
    {
      label: "Coincidencia de veredicto",
      value:
        report.verdictAgreementRate !== null
          ? `${report.verdictAgreementRate.toFixed(1)}%`
          : "—",
      hint: "Acuerdo exacto en concepto final",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-100 px-4 py-3 text-xs leading-relaxed text-slate-600">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
        <p>
          <strong className="text-slate-800">Validación científica Human-in-the-Loop (OE4): </strong>
          Las métricas comparan las calificaciones automáticas de AURA contra el promedio de las
          evaluaciones paralelas registradas por los jurados docentes UTS.
        </p>
      </div>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {kpis.map((kpi) => (
          <Card key={kpi.label} padding="sm">
            <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
            <p className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {kpi.value}
            </p>
            <p className="mt-1 text-xs text-slate-600">{kpi.hint}</p>
          </Card>
        ))}
      </section>

      <Card
        title="Comparativa por criterios de la rúbrica UTS"
        subtitle="Verde institucional (AURA) frente a Azul analítico (Jurado Humano)"
        headerAction={
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={isExportingCsv}
            onClick={onExportCsv}
            leftIcon={<Download className="h-4 w-4" />}
          >
            Exportar dataset CSV
          </Button>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {report.criteriaComparison.map((crit) => (
            <div
              key={crit.code}
              className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">
                  {crit.label}{" "}
                  <span className="font-normal text-slate-500">
                    ({Math.round(crit.weight * 100)}%)
                  </span>
                </p>
                <span className="text-xs font-medium text-slate-600 tabular-nums">
                  MAE {crit.mae.toFixed(2)} · Sesgo {formatSigned(crit.meanBias, 2)}
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-emerald-800">AURA</span>
                  <span className="font-semibold text-emerald-900 tabular-nums">
                    {crit.meanAuraScore.toFixed(2)} / 5.0
                  </span>
                </div>
                <ProgressBar value={(crit.meanAuraScore / 5) * 100} tone="brand" />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-sky-800">Jurado Humano</span>
                  <span className="font-semibold text-sky-900 tabular-nums">
                    {crit.meanHumanScore.toFixed(2)} / 5.0
                  </span>
                </div>
                <ProgressBar value={(crit.meanHumanScore / 5) * 100} tone="info" />
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card
        title="Detalle pareado por sustentación"
        subtitle="Base auditable de puntajes y conceptos comparados (incluida en el CSV)"
        headerAction={<BarChart3 className="h-5 w-5 text-slate-400" aria-hidden="true" />}
      >
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead>
              <tr className="bg-slate-100/80 text-slate-600">
                <th className="px-3 py-2.5 font-semibold">Proyecto / Fecha</th>
                <th className="px-3 py-2.5 font-semibold">Formato</th>
                <th className="px-3 py-2.5 font-semibold">Nota AURA</th>
                <th className="px-3 py-2.5 font-semibold">Nota Docente</th>
                <th className="px-3 py-2.5 font-semibold">Diferencia</th>
                <th className="px-3 py-2.5 font-semibold">Veredictos</th>
                <th className="px-3 py-2.5 font-semibold">Acuerdo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {report.sessionPairs.map((pair) => {
                const auraBadge = resolveVerdictBadge(pair.auraVerdict);
                const humanBadge = resolveVerdictBadge(pair.humanVerdict);
                return (
                  <tr key={pair.sessionId}>
                    <td className="px-3 py-3">
                      <p className="font-semibold text-slate-900">{pair.projectTitle}</p>
                      <p className="mt-0.5 text-slate-500">
                        {formatAcademicDate(pair.evaluatedAt)} · {pair.humanEvaluationsCount}{" "}
                        {pair.humanEvaluationsCount === 1 ? "jurado" : "jurados"}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant={pair.fdcType === "FDC_125" ? "brand" : "info"} size="sm">
                        {pair.fdcType === "FDC_125" ? "F-DC-125" : "F-DC-124"}
                      </Badge>
                    </td>
                    <td className="px-3 py-3 font-semibold text-emerald-800 tabular-nums">
                      {pair.auraScore.toFixed(2)}
                    </td>
                    <td className="px-3 py-3 font-semibold text-sky-800 tabular-nums">
                      {pair.humanScore.toFixed(2)}
                    </td>
                    <td className="px-3 py-3 font-medium text-slate-700 tabular-nums">
                      {formatSigned(pair.scoreDiff, 2)}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={auraBadge.badgeVariant} size="sm">
                          A: {auraBadge.label}
                        </Badge>
                        <Badge variant={humanBadge.badgeVariant} size="sm">
                          D: {humanBadge.label}
                        </Badge>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant={pair.verdictAgreement ? "success" : "warning"} size="sm">
                        {pair.verdictAgreement ? "Coincide" : "Difiere"}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
