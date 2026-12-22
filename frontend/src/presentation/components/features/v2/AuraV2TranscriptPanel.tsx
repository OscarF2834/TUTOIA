import { FileText, Loader2, Send } from "lucide-react";
import type { AuraV2Transcription } from "@/presentation/hooks/useAuraV2Transcription";
import type { AuraV2TurnEvaluation } from "@/presentation/hooks/useAuraV2TurnEvaluation";

interface Props {
  transcription: AuraV2Transcription;
  turn: AuraV2TurnEvaluation;
  disabled: boolean;
}

export function AuraV2TranscriptPanel({ transcription, turn, disabled }: Props) {
  const { value, transcribe, cancel } = transcription;
  const submitDisabled = disabled || !turn.canSubmit || turn.isBusy;

  return (
    <div className="w-full space-y-3 border-t border-slate-700/60 pt-3" aria-live="polite">
      {value.status === "ready" ? (
        <div className="space-y-3 text-left">
          <h3 className="flex items-center gap-2 font-semibold text-cyan-200">
            <FileText size={16} aria-hidden="true" /> Transcripción de tu respuesta
          </h3>
          <p className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-900 p-3 text-sm leading-relaxed text-slate-100">
            {value.transcript}
          </p>
          {turn.message && (
            <p role="alert" className="rounded-lg border border-amber-400/30 bg-amber-950/25 px-3 py-2 text-xs text-amber-100">
              {turn.message}
            </p>
          )}
          <div className="flex flex-col items-center gap-2 text-center">
            <p className="text-slate-300">
              {turn.status === "rejected"
                ? "Graba una respuesta más completa antes de enviarla."
                : "Verifica el texto con tu grabación y envía tu respuesta cuando estés listo."}
            </p>
            {turn.status !== "rejected" && (
              <button
                type="button"
                disabled={submitDisabled}
                onClick={() => void turn.submit()}
                className="inline-flex items-center gap-2 rounded-full bg-emerald-400 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send size={15} aria-hidden="true" />
                <span>{turn.status === "error" ? "Reintentar envío" : "Enviar respuesta"}</span>
              </button>
            )}
          </div>
        </div>
      ) : value.status === "pending" ? (
        <>
          <p role="status" className="flex items-center justify-center gap-2 text-cyan-100">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Transcribiendo tu respuesta…
          </p>
          <button type="button" onClick={cancel} className="rounded-full border border-slate-500 px-4 py-2 text-slate-100">
            Dejar de esperar
          </button>
        </>
      ) : (
        <>
          {value.status === "error" && <p role="alert" className="text-amber-200">{value.message}</p>}
          <p className="mx-auto max-w-md leading-relaxed text-slate-300">
            Al transcribir, enviarás a Gemini tu grabación y términos técnicos de tu proyecto para convertir tu voz en texto.
          </p>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void transcribe()}
            className="inline-flex items-center gap-2 rounded-full bg-cyan-300 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:opacity-50"
          >
            <FileText size={16} aria-hidden="true" />
            {value.status === "error" ? "Reintentar transcripción" : "Transcribir respuesta"}
          </button>
        </>
      )}
    </div>
  );
}
