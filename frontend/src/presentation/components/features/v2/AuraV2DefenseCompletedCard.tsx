import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  TrendingUp,
  Upload,
  Volume2,
} from "lucide-react";
import type { AuraV2Verdict } from "@/domain/models/auraV2";
import type { AuraV2LiveSubtitleView } from "@/domain/models/auraV2Live";
import { AuraV2LiveSubtitleBox } from "@/presentation/components/features/v2/AuraV2LiveSubtitleBox";
import type { AuraV2DefenseResultsState } from "@/presentation/hooks/useAuraV2DefenseResults";

export interface AuraV2DefenseCompletedCardProps {
  projectTitle: string;
  resultsState: AuraV2DefenseResultsState;
  isLiveActive?: boolean;
  isAuraSpeaking?: boolean;
  liveSubtitle?: AuraV2LiveSubtitleView;
  onNewDocument: () => void;
  onBackToWelcome: () => void;
}

const VERDICT_STYLE: Record<AuraV2Verdict, { label: string; badge: string }> = {
  APROBADO: {
    label: "APROBADO",
    badge: "border-emerald-400/45 bg-emerald-500/15 text-emerald-200",
  },
  APLAZADO: {
    label: "APLAZADO",
    badge: "border-amber-400/45 bg-amber-500/15 text-amber-200",
  },
  NO_APROBADO: {
    label: "NO APROBADO",
    badge: "border-rose-400/45 bg-rose-500/15 text-rose-200",
  },
};

export function AuraV2DefenseCompletedCard({
  projectTitle,
  resultsState,
  isLiveActive = false,
  isAuraSpeaking = false,
  liveSubtitle,
  onNewDocument,
  onBackToWelcome,
}: AuraV2DefenseCompletedCardProps) {
  const { status, results, errorMessage, isSpeakingClosing, closingAudioIssue, closingAudioNotice } = resultsState;

  const navActions = (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <button
        type="button"
        onClick={onNewDocument}
        className="inline-flex items-center gap-2 rounded-full border border-cyan-300/45 bg-cyan-500/15 px-4 py-2 text-xs font-medium text-cyan-50 transition hover:bg-cyan-400/25"
      >
        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Cargar otro documento</span>
      </button>
      <button
        type="button"
        onClick={onBackToWelcome}
        className="inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs text-slate-400 transition hover:text-slate-200"
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Volver a la bienvenida</span>
      </button>
    </div>
  );

  if (status === "idle" || status === "loading") {
    return (
      <section aria-label="Cargando resultados finales" className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center">
        <div className="w-full rounded-2xl border border-cyan-400/25 bg-slate-900/65 px-6 py-6 backdrop-blur-md">
          <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.2em] text-cyan-300">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Consolidando resultados</span>
          </div>
          <h2 className="mt-2 text-base font-medium text-slate-100 md:text-lg">{projectTitle}</h2>
          <p className="mt-2 text-xs text-slate-300 md:text-sm">
            Recuperando tu calificación y retroalimentación desde el servidor…
          </p>
        </div>
      </section>
    );
  }

  if (status === "error" || !results) {
    return (
      <section aria-label="Error al consultar resultados" className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center">
        <div className="w-full rounded-2xl border border-amber-400/35 bg-amber-950/25 px-6 py-5 backdrop-blur-md">
          <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.18em] text-amber-300">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <span>No fue posible cargar los resultados</span>
          </div>
          <p className="mt-2 text-sm text-amber-100/95">
            {errorMessage ?? "Ocurrió un inconveniente al consultar tus resultados."}
          </p>
          <button
            type="button"
            onClick={resultsState.retryLoad}
            className="mt-4 inline-flex items-center gap-2 rounded-full border border-cyan-300/50 bg-cyan-500/20 px-5 py-2 text-xs font-medium text-cyan-50 transition hover:bg-cyan-400/30"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reintentar consulta</span>
          </button>
        </div>
        {navActions}
      </section>
    );
  }

  const verdictStyle = VERDICT_STYLE[results.verdict];

  return (
    <section
      aria-label="Resultados finales de la sustentación"
      className="mx-auto flex w-full max-w-3xl flex-col items-center gap-4 text-left"
    >
      <div className="w-full space-y-5 rounded-2xl border border-cyan-400/25 bg-slate-900/65 p-5 backdrop-blur-md md:p-6">
        <header className="flex flex-col items-center justify-between gap-4 border-b border-slate-700/60 pb-4 text-center sm:flex-row sm:text-left">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.2em] text-cyan-300">
              <Award className="h-4 w-4" aria-hidden="true" />
              <span>Sustentación finalizada</span>
            </div>
            <h2 className="text-base font-medium text-slate-100 md:text-lg">{projectTitle}</h2>
            <p className="text-xs text-slate-400">
              {results.totalQuestions} preguntas principales · {results.totalTurnsEvaluated} turnos evaluados
            </p>
          </div>
          <div className="flex flex-col items-center gap-1.5 sm:items-end">
            <div className="text-3xl font-semibold tabular-nums text-white">
              {results.overallScore.toFixed(2)}
              <span className="ml-1 text-sm font-normal text-slate-400">/ 5.00</span>
            </div>
            <span className={`inline-flex items-center rounded-full border px-3 py-0.5 text-xs font-semibold tracking-wide ${verdictStyle.badge}`}>
              {verdictStyle.label}
            </span>
          </div>
        </header>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {results.criteria.map((crit) => {
            const pct = Math.max(0, Math.min(100, (crit.averageScore / 5) * 100));
            return (
              <div key={crit.code} className="rounded-xl border border-slate-700/60 bg-slate-950/55 p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-100">{crit.label}</span>
                  <span className="rounded-full bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300">
                    {Math.round(crit.weight * 100)}%
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div className="h-full rounded-full bg-cyan-400/85 transition-all" style={{ width: `${pct}%` }} />
                </div>
                <p className="mt-1.5 text-right text-xs font-medium tabular-nums text-cyan-200">
                  {crit.averageScore.toFixed(2)} / 5.00
                </p>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-emerald-400/20 bg-emerald-950/15 p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Fortalezas
            </h3>
            {results.strengths.length > 0 ? (
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-200">
                {results.strengths.map((item) => (
                  <li key={item}>• {item}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-slate-400">No se registraron fortalezas adicionales.</p>
            )}
          </div>
          <div className="rounded-xl border border-amber-400/20 bg-amber-950/15 p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-300">
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" /> Oportunidades de mejora
            </h3>
            {results.improvements.length > 0 ? (
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-slate-200">
                {results.improvements.map((item) => (
                  <li key={item}>• {item}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-slate-400">No se registraron oportunidades de mejora adicionales.</p>
            )}
          </div>
        </div>

        {isLiveActive && (
          <AuraV2LiveSubtitleBox
            text={liveSubtitle?.auraText ?? null}
            isSpeaking={isAuraSpeaking}
            interrupted={liveSubtitle?.auraInterrupted}
            speakerLabel="Cierre de AURA en vivo"
            fallbackPlaceholder="AURA está presentando el cierre oficial de tu sustentación…"
            compact
          />
        )}

        {results.closingMessage && (
          <div className="rounded-xl border border-slate-700/60 bg-slate-950/55 p-3.5">
            <p className="text-xs leading-relaxed text-slate-200 md:text-sm">{results.closingMessage}</p>
            {closingAudioNotice && (
              <p role="status" className="mt-2 text-xs text-amber-200">{closingAudioNotice}</p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSpeakingClosing}
                onClick={resultsState.replayClosingSpeech}
                className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/45 bg-cyan-500/15 px-3.5 py-1.5 text-xs font-medium text-cyan-50 transition hover:bg-cyan-400/25 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{closingAudioIssue ? "Escuchar cierre" : "Repetir cierre"}</span>
              </button>
              {closingAudioIssue && (
                <button
                  type="button"
                  onClick={resultsState.dismissAudioIssue}
                  className="rounded-full border border-slate-600/60 px-3 py-1.5 text-xs text-slate-300 transition hover:border-slate-400"
                >
                  Continuar leyendo
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-xl border border-cyan-400/20 bg-cyan-950/20 px-3.5 py-2.5 text-xs text-cyan-100/90">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
          <p>{results.humanInTheLoopNotice}</p>
        </div>
      </div>

      {navActions}
    </section>
  );
}
