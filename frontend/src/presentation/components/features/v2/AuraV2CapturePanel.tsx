import { Check, Loader2, Mic, RotateCcw, Square, Trash2 } from "lucide-react";
import type { AuraV2Stage } from "@/domain/models/auraV2";
import { AuraV2TranscriptPanel } from "./AuraV2TranscriptPanel";
import type { AuraV2Transcription } from "@/presentation/hooks/useAuraV2Transcription";
import type { AuraV2TurnEvaluation } from "@/presentation/hooks/useAuraV2TurnEvaluation";
import type { OralCapturedClip } from "@/presentation/hooks/useAuraV2OralCapture";

export interface AuraV2CapturePanelProps {
  stage: AuraV2Stage;
  isAuraSpeaking: boolean;
  hasConsent: boolean;
  autoStopOnSilence: boolean;
  elapsedSeconds: number;
  hasSpoken: boolean;
  silenceCountdownMs: number | null;
  capturedClip: OralCapturedClip | null;
  transcription: AuraV2Transcription;
  turn: AuraV2TurnEvaluation;
  captureError: string | null;
  onStartCapture: () => void;
  onFinishCapture: () => void;
  onCancelCapture: () => void;
  onRepeatCapture: () => void;
  onDiscardCapture: () => void;
  onToggleAutoSilence: () => void;
}

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function AuraV2CapturePanel({
  stage,
  isAuraSpeaking,
  hasConsent,
  autoStopOnSilence,
  elapsedSeconds,
  hasSpoken,
  silenceCountdownMs,
  capturedClip,
  transcription,
  turn,
  captureError,
  onStartCapture,
  onFinishCapture,
  onCancelCapture,
  onRepeatCapture,
  onDiscardCapture,
  onToggleAutoSilence,
}: AuraV2CapturePanelProps) {
  if (stage === "DEFENSE_REQUESTING_PERMISSION") {
    return (
      <div className="mt-4 flex flex-col items-center gap-2.5 rounded-xl border border-cyan-400/25 bg-slate-950/55 px-4 py-3 text-xs">
        <div className="inline-flex items-center gap-2 text-cyan-100">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" aria-hidden="true" />
          <span>Solicitando permiso de micrófono…</span>
        </div>
        <button
          type="button"
          onClick={onCancelCapture}
          className="rounded-full border border-slate-600/60 bg-slate-900/60 px-3.5 py-1 text-slate-300 transition hover:border-rose-400/50 hover:text-rose-200"
        >
          Cancelar
        </button>
      </div>
    );
  }

  if (stage === "DEFENSE_LISTENING") {
    const countdownSecs = silenceCountdownMs !== null ? Math.ceil(silenceCountdownMs / 1000) : null;
    return (
      <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-emerald-400/30 bg-emerald-950/20 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center justify-center gap-3 text-emerald-100">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Mic className="h-3.5 w-3.5 animate-pulse text-emerald-300" aria-hidden="true" />
            <span>Escuchando tu respuesta</span>
          </span>
          <span className="rounded-full border border-emerald-400/30 bg-slate-950/60 px-2.5 py-0.5 font-mono text-emerald-200">
            {formatTimer(elapsedSeconds)}
          </span>
          <span className="text-slate-300">
            {hasSpoken ? "Voz detectada" : "Esperando tu voz…"}
          </span>
        </div>

        {countdownSecs !== null && countdownSecs > 0 && (
          <p className="text-[11px] text-cyan-200/90">
            Cierre automático por silencio en {countdownSecs}s…
          </p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={onFinishCapture}
            className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/50 bg-cyan-500/20 px-4 py-1.5 font-medium text-cyan-50 transition hover:bg-cyan-400/30"
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            <span>Finalizar grabación</span>
          </button>
          <button
            type="button"
            onClick={onCancelCapture}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-600/60 bg-slate-900/60 px-3.5 py-1.5 text-slate-200 transition hover:border-rose-400/50 hover:text-rose-200"
          >
            <span>Cancelar</span>
          </button>
          <button
            type="button"
            onClick={onToggleAutoSilence}
            className="rounded-full border border-slate-700/70 bg-slate-950/60 px-3 py-1.5 text-[11px] text-slate-300 transition hover:border-slate-500"
          >
            Silencio automático: {autoStopOnSilence ? "Activo" : "Manual"}
          </button>
        </div>
      </div>
    );
  }

  if (stage === "DEFENSE_PROCESSING_AUDIO") {
    return (
      <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-4 py-1.5 text-xs text-cyan-100">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>Procesando audio grabado…</span>
      </div>
    );
  }

  if (stage === "DEFENSE_EVALUATING_TURN") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="mt-4 flex flex-col items-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-950/25 px-4 py-3 text-xs text-cyan-100"
      >
        <div className="inline-flex items-center gap-2 font-medium">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" aria-hidden="true" />
          <span>AURA está analizando tu respuesta…</span>
        </div>
        <p className="text-[11px] text-slate-300">
          Espera un momento mientras preparamos el siguiente paso de tu sustentación.
        </p>
      </div>
    );
  }

  if (stage === "DEFENSE_ANSWER_CAPTURED" && capturedClip) {
    const sizeKb = Math.max(1, Math.round(capturedClip.sizeBytes / 1024));
    const actionsLocked = isAuraSpeaking || turn.isBusy || transcription.value.status === "pending";
    return (
      <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-cyan-400/25 bg-slate-950/55 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center justify-center gap-2 text-emerald-200">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Tu grabación ({formatTimer(capturedClip.durationSeconds)} · {sizeKb} KB)</span>
        </div>
        <audio controls aria-label="Escuchar mi respuesta" src={capturedClip.playbackUrl} className="h-9 w-full max-w-sm" />
        <AuraV2TranscriptPanel transcription={transcription} turn={turn} disabled={isAuraSpeaking} />
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            disabled={actionsLocked}
            onClick={onRepeatCapture}
            className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/45 bg-cyan-500/15 px-4 py-1.5 font-medium text-cyan-50 transition hover:bg-cyan-400/25 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Repetir grabación</span>
          </button>
          <button
            type="button"
            disabled={actionsLocked}
            onClick={onDiscardCapture}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-600/60 bg-slate-900/60 px-3.5 py-1.5 text-slate-300 transition hover:border-rose-400/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Descartar</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 flex flex-col items-center gap-2.5">
      {captureError && (
        <p className="w-full rounded-xl border border-amber-400/30 bg-amber-950/25 px-3 py-2 text-xs text-amber-100">
          {captureError}
        </p>
      )}
      <button
        type="button"
        disabled={isAuraSpeaking}
        onClick={onStartCapture}
        className="inline-flex items-center gap-2 rounded-full border border-emerald-400/45 bg-emerald-500/20 px-5 py-2 text-xs font-medium text-emerald-50 transition hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-45"
      >
        <Mic className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{hasConsent ? "Responder por voz" : "Autorizar micrófono y responder"}</span>
      </button>
    </div>
  );
}
