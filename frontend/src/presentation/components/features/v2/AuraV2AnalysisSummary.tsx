import { ArrowLeft, CheckCircle2, FileText, Loader2, RefreshCw, X } from "lucide-react";
import type { AuraV2AnalysisProgress } from "@/domain/models/auraV2";
import type { FdcDocumentResult } from "@/domain/models/fdc";

export interface AuraV2AnalysisSummaryProps {
  mode: "analyzing" | "summary";
  progress: AuraV2AnalysisProgress | null;
  result: FdcDocumentResult | null;
  metadataFallbackDocumentId: string | null;
  metadataRecovering: boolean;
  onCancelAnalysis: () => void;
  onRetryMetadata: () => void;
  onNewDocument: () => void;
  onBackToWelcome: () => void;
}

export function AuraV2AnalysisSummary({
  mode,
  progress,
  result,
  metadataFallbackDocumentId,
  metadataRecovering,
  onCancelAnalysis,
  onRetryMetadata,
  onNewDocument,
  onBackToWelcome,
}: AuraV2AnalysisSummaryProps) {
  if (mode === "analyzing") {
    return (
      <section
        aria-label="Progreso real del análisis documental"
        className="mt-4 flex w-full max-w-xl flex-col items-center gap-3 rounded-2xl border border-indigo-500/35 bg-slate-900/65 px-5 py-4 text-center backdrop-blur-md"
      >
        <div className="inline-flex items-center gap-2 text-sm font-medium text-indigo-200" aria-live="polite">
          <Loader2 className="h-4 w-4 animate-spin text-cyan-300" aria-hidden="true" />
          <span>{progress?.label ?? "Iniciando conexión con el servidor..."}</span>
        </div>
        <p className="text-xs text-slate-400">
          Cada estado mostrado corresponde a una etapa real del backend.
        </p>
        <button
          type="button"
          onClick={onCancelAnalysis}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/70 px-4 py-1.5 text-xs font-medium text-slate-200 transition hover:border-rose-400/60 hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Cancelar análisis</span>
        </button>
      </section>
    );
  }

  const authorsText =
    result?.project.authors
      .map((a) => a.fullName.trim())
      .filter(Boolean)
      .join(", ") || null;

  return (
    <section
      aria-label="Resumen del documento F-DC-125 analizado"
      className="mt-4 w-full max-w-xl rounded-2xl border border-cyan-500/30 bg-slate-900/70 p-4 text-left backdrop-blur-md"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-500/10 text-emerald-300">
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wider text-cyan-300">
            Revisión completada · F-DC-125
          </p>
          <h2 className="mt-0.5 text-sm font-semibold text-slate-100 sm:text-base">
            {result?.project.title ?? "Documento F-DC-125 analizado"}
          </h2>
          {authorsText && (
            <p className="mt-1 text-xs text-slate-300">
              <span className="text-slate-400">Estudiantes:</span> {authorsText}
            </p>
          )}
        </div>
      </div>

      {result && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-300">
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-950/60 px-2.5 py-0.5">
            <FileText className="h-3 w-3 text-cyan-300" aria-hidden="true" />
            Coherencia: {result.analysis.overallCoherenceLevel}
          </span>
          <span className="rounded-full border border-slate-700/80 bg-slate-950/60 px-2.5 py-0.5">
            Focos detectados: {result.analysis.detectedGaps.length}
          </span>
        </div>
      )}

      {!result && metadataFallbackDocumentId && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-950/25 px-3 py-2 text-xs text-amber-200">
          <span>El análisis terminó, pero no fue posible leer los metadatos.</span>
          <button
            type="button"
            onClick={onRetryMetadata}
            disabled={metadataRecovering}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 px-2.5 py-1 text-[11px] font-medium hover:bg-amber-500/20 disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${metadataRecovering ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Reintentar lectura</span>
          </button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToWelcome}
            className="inline-flex items-center gap-1 text-xs text-slate-400 transition hover:text-cyan-200"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Bienvenida</span>
          </button>
          <button
            type="button"
            onClick={onNewDocument}
            className="text-xs text-slate-300 underline decoration-slate-600 underline-offset-2 transition hover:text-white"
          >
            Cargar otro documento
          </button>
        </div>

        <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-medium text-cyan-200">
          Listo para confirmación (próxima fase)
        </span>
      </div>
    </section>
  );
}
