import {
  ClipboardCheck,
  ExternalLink,
  FileDown,
  FileText,
  GraduationCap,
  Users,
} from "lucide-react";
import type { ActaExportFormat } from "@/domain/models/defense";
import type { DefenseHistoryItem } from "@/domain/models/validation";
import { DEFENSE_STATE_LABELS, JURY_PROFILE_LABELS } from "@/domain/rules/defenseRules";
import { formatAcademicDate, resolveVerdictBadge } from "@/domain/rules/validationRules";
import { Badge, Button, Card } from "@/presentation/components/ui";

export interface DefenseHistoryTableProps {
  items: DefenseHistoryItem[];
  total: number;
  isLoading: boolean;
  downloadingActaKey: string | null;
  onOpenInSala: (sessionId: string) => void;
  onDownloadActa: (sessionId: string, format: ActaExportFormat) => void;
  onOpenEvaluateModal: (item: DefenseHistoryItem) => void;
}

export function DefenseHistoryTable({
  items,
  total,
  isLoading,
  downloadingActaKey,
  onOpenInSala,
  onDownloadActa,
  onOpenEvaluateModal,
}: DefenseHistoryTableProps) {
  if (isLoading && items.length === 0) {
    return (
      <Card title="Cargando historial de sustentaciones">
        <p className="text-sm text-slate-600">
          Consultando sesiones registradas, actas y evaluaciones docentes en la base institucional…
        </p>
      </Card>
    );
  }

  if (items.length === 0) {
    return (
      <Card
        title="No hay sustentaciones que coincidan con los filtros"
        subtitle="Ajusta los criterios de búsqueda o inicia una nueva sustentación desde el Módulo 1."
      >
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
          <GraduationCap className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
          <p>
            Cada sustentación iniciada en el Módulo 2 queda registrada automáticamente aquí para
            descargar su acta PDF/Word o registrar la calificación paralela del jurado docente.
          </p>
        </div>
      </Card>
    );
  }

  return (
    <Card
      title="Sustentaciones registradas"
      subtitle={`Mostrando ${items.length} de ${total} sesiones ordenadas de la más reciente a la más antigua`}
    >
      <div className="divide-y divide-slate-200">
        {items.map((item) => {
          const isCompleted = item.state === "COMPLETED";
          const auraBadge = resolveVerdictBadge(item.auraVerdict);
          const pdfLoading = downloadingActaKey === `${item.sessionId}-pdf`;
          const docxLoading = downloadingActaKey === `${item.sessionId}-docx`;

          return (
            <article
              key={item.sessionId}
              className="flex flex-col gap-4 py-4 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={item.fdcType === "FDC_125" ? "brand" : "info"} size="sm">
                    {item.fdcType === "FDC_125" ? "F-DC-125" : "F-DC-124"}
                  </Badge>
                  <Badge variant={isCompleted ? "success" : "neutral"} size="sm" dot>
                    {DEFENSE_STATE_LABELS[item.state]}
                  </Badge>
                  <Badge variant="neutral" size="sm">
                    {JURY_PROFILE_LABELS[item.juryProfile]}
                  </Badge>
                </div>

                <h3 className="text-base font-semibold leading-snug text-slate-900">
                  {item.projectTitle}
                </h3>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {item.authors.length > 0 ? item.authors.join(" · ") : "Sustentante no registrado"}
                  </span>
                  <span>{item.academicProgram}</span>
                  <span>{formatAcademicDate(item.completedAt || item.createdAt)}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-xs">
                    <span className="font-medium text-emerald-900">Nota AURA:</span>
                    <span className="font-semibold text-emerald-950 tabular-nums">
                      {item.auraScore !== null ? `${item.auraScore.toFixed(2)} / 5.0` : "En curso"}
                    </span>
                    {isCompleted && (
                      <Badge variant={auraBadge.badgeVariant} size="sm">
                        {auraBadge.label}
                      </Badge>
                    )}
                  </div>

                  {item.hasHumanEvaluation && item.humanAverageScore !== null ? (
                    <div className="inline-flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50/80 px-2.5 py-1 text-xs">
                      <span className="font-medium text-sky-900">Jurado Humano:</span>
                      <span className="font-semibold text-sky-950 tabular-nums">
                        {item.humanAverageScore.toFixed(2)} / 5.0
                      </span>
                      <Badge variant="info" size="sm">
                        {item.humanEvaluationsCount}{" "}
                        {item.humanEvaluationsCount === 1 ? "evaluación" : "evaluaciones"}
                      </Badge>
                    </div>
                  ) : (
                    isCompleted && (
                      <Badge variant="warning" size="sm" dot>
                        Pendiente revisión docente
                      </Badge>
                    )
                  )}
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenInSala(item.sessionId)}
                  leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
                >
                  Abrir en Sala
                </Button>

                {isCompleted && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={downloadingActaKey !== null}
                      isLoading={pdfLoading}
                      onClick={() => onDownloadActa(item.sessionId, "pdf")}
                      leftIcon={<FileDown className="h-3.5 w-3.5" />}
                    >
                      PDF
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={downloadingActaKey !== null}
                      isLoading={docxLoading}
                      onClick={() => onDownloadActa(item.sessionId, "docx")}
                      leftIcon={<FileText className="h-3.5 w-3.5" />}
                    >
                      Word
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => onOpenEvaluateModal(item)}
                      leftIcon={<ClipboardCheck className="h-3.5 w-3.5" />}
                    >
                      Evaluar (Docente)
                    </Button>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </Card>
  );
}
