import { CheckCircle2, Clock, Mic, MicOff, RotateCcw, Upload } from "lucide-react";
import type { AuraV2Stage, ReadyMicStatus } from "@/domain/models/auraV2";
import type { AuraV2LiveSubtitleView } from "@/domain/models/auraV2Live";
import type { FdcDocumentResult } from "@/domain/models/fdc";
import { getAuraV2FallbackText } from "@/domain/rules/auraV2Scripts";
import { AuraV2LiveSubtitleBox } from "@/presentation/components/features/v2/AuraV2LiveSubtitleBox";

export interface AuraV2ReadyStageProps {
  stage: AuraV2Stage;
  result: FdcDocumentResult | null;
  speechParams: Readonly<Record<string, string>>;
  micStatus: ReadyMicStatus;
  micSupported: boolean;
  interimTranscript: string;
  isSpeakingPrompt: boolean;
  isLiveActive?: boolean;
  isAuraSpeaking?: boolean;
  liveSubtitle?: AuraV2LiveSubtitleView;
  lastNotice: string | null;
  onConfirmReady: () => void;
  onNeedMoreTime: () => void;
  onStartMic: () => void;
  onStopMic: () => void;
  onNewDocument: () => void;
  onBackToWelcome: () => void;
}

const MIC_STATUS_LABEL: Readonly<Record<ReadyMicStatus, string>> = {
  idle: "Micrófono en espera",
  prompting: "Solicitando permiso de micrófono",
  listening: "Escuchando respuesta",
  denied: "Permiso de micrófono denegado. Usa los botones para continuar.",
  "no-speech": "No se detectó voz (silencio). Reintenta o usa los botones.",
  unsupported: "Dictado por voz no disponible en este navegador",
  paused: "Micrófono en pausa",
  error: "Error de reconocimiento de voz. Puedes reintentar o usar los botones.",
};

export function AuraV2ReadyStage({
  stage,
  result,
  speechParams,
  micStatus,
  micSupported,
  interimTranscript,
  isSpeakingPrompt,
  isLiveActive = false,
  isAuraSpeaking = false,
  liveSubtitle,
  lastNotice,
  onConfirmReady,
  onNeedMoreTime,
  onStartMic,
  onStopMic,
  onNewDocument,
  onBackToWelcome,
}: AuraV2ReadyStageProps) {
  const promptText = getAuraV2FallbackText("ASK_READY_CONFIRMATION", speechParams);
  const projectTitle = result?.project.title?.trim() ?? null;
  const authorNames =
    result?.project.authors
      ?.map((author) => author.fullName.trim())
      .filter(Boolean) ?? [];

  if (stage === "PREPARING_DEFENSE") {
    return (
      <section className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center">
        <div className="w-full rounded-2xl border border-emerald-400/25 bg-emerald-950/20 px-6 py-5 backdrop-blur-md">
          <div className="mb-2 flex items-center justify-center gap-2 text-xs font-medium uppercase tracking-[0.2em] text-emerald-300/90">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>Confirmación registrada</span>
          </div>
          <h2 className="text-base font-medium text-slate-100 md:text-lg">
            {projectTitle ?? "Tu proyecto F-DC-125"}
          </h2>
          {authorNames.length > 0 && (
            <p className="mt-1 text-xs text-slate-300/80 md:text-sm">
              {authorNames.join(" · ")}
            </p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-slate-300/90 md:text-sm">
            Gracias por confirmar. Conservo la revisión de tu documento y todo está preparado para iniciar la sustentación oral.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onNewDocument}
            className="inline-flex items-center gap-2 rounded-full border border-slate-500/40 bg-slate-900/50 px-4 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-300/60 hover:text-white focus:outline-none focus:ring-2 focus:ring-cyan-400/60"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Cargar otro documento
          </button>
          <button
            type="button"
            onClick={onBackToWelcome}
            className="inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs text-slate-400 transition hover:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-400/60"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Volver a la bienvenida
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col items-center gap-4 text-center">
      <div className="w-full rounded-2xl border border-cyan-400/20 bg-slate-900/55 px-6 py-4 backdrop-blur-md">
        {isLiveActive ? (
          <AuraV2LiveSubtitleBox
            text={liveSubtitle?.auraText ?? null}
            isSpeaking={isAuraSpeaking}
            interrupted={liveSubtitle?.auraInterrupted}
            fallbackPlaceholder="AURA te preguntará si estás listo para iniciar la sustentación…"
            compact
          />
        ) : (
          <p className="text-sm leading-relaxed text-slate-100 md:text-base">{promptText}</p>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-300/85">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 ${
              isLiveActive || micStatus === "listening"
                ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-200"
                : "border-slate-600/40 bg-slate-950/40 text-slate-300"
            }`}
          >
            {isLiveActive || micStatus === "listening" ? (
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {isLiveActive
                ? "Escucha continua activa · Puedes confirmar o interrumpir en cualquier momento"
                : isSpeakingPrompt
                  ? "Espera a que AURA termine de hablar"
                  : MIC_STATUS_LABEL[micStatus]}
            </span>
          </span>
        </div>

        {(isLiveActive ? liveSubtitle?.userText : interimTranscript) && (
          <p className="mt-2 text-xs italic text-cyan-200/85">
            “{isLiveActive ? liveSubtitle?.userText : interimTranscript}”
          </p>
        )}

        {lastNotice && (
          <p className="mt-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100/95">
            {lastNotice}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={onConfirmReady}
          className="inline-flex items-center gap-2 rounded-full border border-cyan-300/50 bg-cyan-500/20 px-5 py-2.5 text-sm font-medium text-cyan-50 shadow-[0_0_24px_rgba(34,211,238,0.2)] transition hover:bg-cyan-400/30 focus:outline-none focus:ring-2 focus:ring-cyan-300/70"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          Estoy listo
        </button>

        <button
          type="button"
          onClick={onNeedMoreTime}
          className="inline-flex items-center gap-2 rounded-full border border-slate-500/45 bg-slate-900/60 px-5 py-2.5 text-sm font-medium text-slate-200 transition hover:border-slate-300/60 hover:text-white focus:outline-none focus:ring-2 focus:ring-cyan-400/60"
        >
          <Clock className="h-4 w-4" aria-hidden="true" />
          Necesito un momento
        </button>

        {!isLiveActive && micSupported && (
          <button
            type="button"
            disabled={isSpeakingPrompt}
            onClick={micStatus === "listening" ? onStopMic : onStartMic}
            className="inline-flex items-center gap-2 rounded-full border border-slate-600/50 bg-slate-950/50 px-4 py-2.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-100 focus:outline-none focus:ring-2 focus:ring-cyan-400/60 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {micStatus === "listening" ? (
              <>
                <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                Pausar micrófono
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                Activar micrófono
              </>
            )}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-4">
        <button
          type="button"
          onClick={onNewDocument}
          className="text-xs text-slate-400 transition hover:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-400/60"
        >
          Cargar otro documento
        </button>
        <button
          type="button"
          onClick={onBackToWelcome}
          className="text-xs text-slate-400 transition hover:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-400/60"
        >
          Volver a la bienvenida
        </button>
      </div>
    </section>
  );
}
