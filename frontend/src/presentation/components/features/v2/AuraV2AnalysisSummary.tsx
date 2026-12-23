import { ArrowLeft, CheckCircle2, FileText, Loader2, RefreshCw, X } from "lucide-react";
import type { AuraV2AnalysisProgress } from "@/domain/models/auraV2";
import type { AuraV2LiveSubtitleView } from "@/domain/models/auraV2Live";
import type { FdcDocumentResult } from "@/domain/models/fdc";
import { AuraV2LiveSubtitleBox } from "@/presentation/components/features/v2/AuraV2LiveSubtitleBox";
import type { MetadataLoadStatus } from "@/presentation/hooks/useAuraV2Analysis";

export interface AuraV2AnalysisSummaryProps {
  mode: "analyzing" | "summary";
  progress: AuraV2AnalysisProgress | null;
  result: FdcDocumentResult | null;
  metadataStatus: MetadataLoadStatus;
  canRetryMetadata: boolean;
  isLiveActive?: boolean;
  isAuraSpeaking?: boolean;
  liveSubtitle?: AuraV2LiveSubtitleView;
  onCancelAnalysis: () => void;
  onRetryMetadata: () => void;
  onNewDocument: () => void;
  onBackToWelcome: () => void;
}

export function AuraV2AnalysisSummary({
  mode,
  progress,
  result,
  metadataStatus,
  canRetryMetadata,
  isLiveActive = false,
  isAuraSpeaking = false,
  liveSubtitle,
  onCancelAnalysis,
  onRetryMetadata,
  onNewDocument,
  onBackToWelcome,
}: AuraV2AnalysisSummaryProps) {
  if (mode === "analyzing") {
    return (
      <section
        aria-label="Revisión del documento F-DC-125"
        className="mt-4 flex w-full max-w-xl flex-col items-center gap-3 rounded-2xl border border-indigo-500/35 bg-slate-900/65 px-5 py-4 text-center backdrop-blur-md"
      >
        <div
          className="inline-flex items-center gap-2 text-sm font-medium text-indigo-200"
          aria-live="polite"
        >
          <Loader2 className="h-4 w-4 animate-spin text-cyan-300" aria-hidden="true" />
          <span>{progress?.label ?? "Iniciando revisión..."}</span>
        </div>
        {isLiveActive && (
          <AuraV2LiveSubtitleBox
            text={liveSubtitle?.auraText ?? null}
            isSpeaking={isAuraSpeaking}
            interrupted={liveSubtitle?.auraInterrupted}
            fallbackPlaceholder="AURA te acompaña mientras revisa el documento…"
            compact
          />
        )}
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

  const isMetadataLoading = metadataStatus === "loading";
  const isMetadataReady = metadataStatus === "ready" && result !== null;
  const isMetadataError = metadataStatus === "error";

  const authorsText =
    result?.project.authors
      .map((a) => a.fullName.trim())
      .filter(Boolean)
      .join(", ") || null;

  return (
    <section
      aria-label="Resumen del proyecto analizado"
      className="mt-4 w-full max-w-xl rounded-2xl border border-cyan-500/30 bg-slate-900/70 p-4 text-left backdrop-blur-md"
    >
      {isMetadataLoading ? (
        <div
          className="flex items-center justify-center gap-2 py-4 text-sm text-cyan-200"
          aria-live="polite"
        >
          <Loader2 className="h-4 w-4 animate-spin text-cyan-300" aria-hidden="true" />
          <span>Recuperando información del proyecto…</span>
        </div>
      ) : isMetadataReady ? (
        <>
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-500/10 text-emerald-300">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-slate-100 sm:text-base">
                {result.project.title}
              </h2>
              {authorsText && (
                <p className="mt-1 text-xs text-slate-300">
                  <span className="text-slate-400">Estudiantes:</span> {authorsText}
                </p>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-300">
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-950/60 px-2.5 py-0.5">
              <FileText className="h-3 w-3 text-cyan-300" aria-hidden="true" />
              Coherencia: {result.analysis.overallCoherenceLevel}
            </span>
            <span className="rounded-full border border-slate-700/80 bg-slate-950/60 px-2.5 py-0.5">
              Focos detectados: {result.analysis.detectedGaps.length}
            </span>
          </div>

          {isLiveActive && (
            <div className="mt-3">
              <AuraV2LiveSubtitleBox
                text={liveSubtitle?.auraText ?? null}
                isSpeaking={isAuraSpeaking}
                interrupted={liveSubtitle?.auraInterrupted}
                fallbackPlaceholder="AURA está preparando el resumen hablado de tu proyecto…"
                compact
              />
            </div>
          )}
        </>
      ) : (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-950/25 px-3 py-2.5 text-xs text-amber-200"
          aria-live="polite"
        >
          <span>No fue posible recuperar la información del proyecto en este momento.</span>
          {canRetryMetadata && (
            <button
              type="button"
              onClick={onRetryMetadata}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 px-2.5 py-1 text-[11px] font-medium hover:bg-amber-500/20"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Reintentar lectura</span>
            </button>
          )}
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

        {isMetadataReady && !isMetadataError && (
          <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-medium text-cyan-200">
            Listo para confirmar inicio
          </span>
        )}
      </div>
    </section>
  );
}
