import { ArrowRight, FileText, Play } from "lucide-react";
import type { AuraV2Stage } from "@/domain/models/auraV2";
import type { AuraV2LiveSubtitleView } from "@/domain/models/auraV2Live";
import { AURA_V2_STATIC_SCRIPTS } from "@/domain/rules/auraV2Scripts";
import { AuraV2LiveSubtitleBox } from "@/presentation/components/features/v2/AuraV2LiveSubtitleBox";

export interface AuraV2WelcomeStageProps {
  stage: AuraV2Stage;
  canContinue: boolean;
  lastNotice: string | null;
  isNativeLiveAvailable?: boolean;
  isLiveActive?: boolean;
  isLiveConnecting?: boolean;
  isAuraSpeaking?: boolean;
  liveSubtitle?: AuraV2LiveSubtitleView;
  onActivateVoice: () => void;
  onContinue: () => void;
  onBackToWelcome: () => void;
}

export function AuraV2WelcomeStage({
  stage,
  canContinue,
  lastNotice,
  isNativeLiveAvailable = false,
  isLiveActive = false,
  isLiveConnecting = false,
  isAuraSpeaking = false,
  liveSubtitle,
  onActivateVoice,
  onContinue,
  onBackToWelcome,
}: AuraV2WelcomeStageProps) {
  if (stage === "AWAITING_DOCUMENT") {
    return (
      <section
        aria-label="Espera de documento F-DC-125"
        className="mt-6 w-full max-w-xl rounded-2xl border border-cyan-500/25 bg-slate-900/65 p-6 text-center backdrop-blur-md"
      >
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-cyan-400/30 bg-cyan-500/10 text-cyan-300">
          <FileText className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-semibold text-slate-100">
          Etapa 2 preparada · Documento F-DC-125
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">
          La presentación de AURA ha concluido y el audio pendiente fue liberado correctamente.
          La carga y el análisis en tiempo real del formato institucional F-DC-125 se habilitarán
          en la siguiente fase.
        </p>
        <button
          type="button"
          onClick={onBackToWelcome}
          className="mt-5 inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/70 px-4 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-400/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
        >
          Volver a la bienvenida
        </button>
      </section>
    );
  }

  return (
    <section
      aria-label="Presentación de AURA"
      className="mt-4 flex w-full max-w-2xl flex-col items-center text-center"
    >
      {isLiveActive || isLiveConnecting ? (
        <div className="w-full max-w-xl">
          <AuraV2LiveSubtitleBox
            text={liveSubtitle?.auraText ?? null}
            isSpeaking={isAuraSpeaking}
            interrupted={liveSubtitle?.auraInterrupted}
            fallbackPlaceholder={
              isLiveConnecting
                ? "Conectando con AURA Live…"
                : "Escuchando el saludo inicial de AURA…"
            }
          />
        </div>
      ) : (
        <p className="max-w-xl rounded-2xl border border-slate-800/90 bg-slate-900/60 px-5 py-3 text-sm leading-relaxed text-slate-200 backdrop-blur-md sm:text-base">
          {AURA_V2_STATIC_SCRIPTS.WELCOME_INTRO}
        </p>
      )}

      {stage === "WELCOME_PREPARING_SPEECH" && (
        <p className="mt-2 text-xs tracking-wide text-cyan-300" aria-live="polite">
          {isLiveConnecting ? "Conectando AURA Live…" : "Preparando voz neuronal de AURA..."}
        </p>
      )}

      {lastNotice && (
        <p className="mt-2 max-w-lg text-xs text-amber-300/90" aria-live="polite">
          {lastNotice}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
        {stage === "WELCOME_AUTOPLAY_BLOCKED" && (
          <button
            type="button"
            onClick={onActivateVoice}
            className="inline-flex items-center gap-2 rounded-full border border-cyan-400/60 bg-cyan-500/20 px-6 py-2.5 text-sm font-medium text-cyan-100 shadow-[0_0_24px_rgba(34,211,238,0.22)] transition hover:bg-cyan-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>
              {isNativeLiveAvailable
                ? "Iniciar conversación con AURA Live"
                : "Activar voz de AURA"}
            </span>
          </button>
        )}

        {canContinue && (
          <button
            type="button"
            onClick={onContinue}
            className="inline-flex items-center gap-2 rounded-full bg-cyan-500 px-6 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
          >
            <span>Continuar</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
