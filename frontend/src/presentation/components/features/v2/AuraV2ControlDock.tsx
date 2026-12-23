import { Hand, Mic, MicOff, Pause, Radio, RotateCcw, Volume2, VolumeX } from "lucide-react";
import type { AuraV2VoicePlaybackStatus } from "@/domain/models/auraV2";
import type { AuraV2NativeLiveModeView } from "@/presentation/hooks/useAuraV2Experience";

export interface AuraV2ControlDockProps {
  isMuted: boolean;
  isSpeaking: boolean;
  isPreparing: boolean;
  voiceStatus: AuraV2VoicePlaybackStatus | null;
  liveMode?: AuraV2NativeLiveModeView;
  onToggleMute: () => void;
  onReplay: () => void;
}

function formatEngineBadge(status: AuraV2VoicePlaybackStatus): string {
  if (status.engine === "edge") return "Voz neuronal · es-CO";
  if (status.engine === "gemini-opt-in") return "Voz respaldo · opt-in";
  if (status.engine === "browser") {
    return status.isLocalBrowserVoice ? "Voz local navegador" : "Voz navegador";
  }
  return "Solo texto";
}

function formatLiveStatusBadge(liveMode: AuraV2NativeLiveModeView): string {
  if (liveMode.status === "connecting") return "Conectando voz en vivo…";
  if (liveMode.status === "active") {
    if (liveMode.isMuted) return "AURA en vivo · Micrófono silenciado";
    if (liveMode.isAuraSpeaking) return "AURA hablando · Puedes interrumpir";
    return "AURA en vivo · Escuchando";
  }
  if (liveMode.status === "expired") return "Voz en vivo en pausa (límite de sesión)";
  if (liveMode.status === "paused") return "Voz en vivo en pausa";
  if (liveMode.status === "error") return "Voz tradicional de respaldo";
  return "Voz en vivo disponible";
}

export function AuraV2ControlDock({
  isMuted,
  isSpeaking,
  isPreparing,
  voiceStatus,
  liveMode,
  onToggleMute,
  onReplay,
}: AuraV2ControlDockProps) {
  if (liveMode?.available && liveMode.active) {
    return (
      <div
        role="toolbar"
        aria-label="Controles de conversación en vivo de AURA"
        className="flex flex-wrap items-center justify-center gap-2 rounded-full border border-cyan-500/35 bg-slate-900/80 px-3 py-2 backdrop-blur-md"
      >
        <button
          type="button"
          onClick={liveMode.toggleMute}
          aria-pressed={liveMode.isMuted}
          aria-label={liveMode.isMuted ? "Reactivar micrófono" : "Silenciar micrófono"}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-950/60 px-3 text-xs font-medium text-slate-200 transition hover:border-cyan-500/60 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
        >
          {liveMode.isMuted ? (
            <MicOff className="h-4 w-4 text-amber-300" aria-hidden="true" />
          ) : (
            <Mic className="h-4 w-4 text-cyan-300" aria-hidden="true" />
          )}
          <span>{liveMode.isMuted ? "Micrófono silenciado" : "Micrófono activo"}</span>
        </button>

        <button
          type="button"
          onClick={liveMode.interrupt}
          aria-label="Interrumpir a AURA"
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-medium text-amber-200 transition hover:border-amber-400 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
        >
          <Hand className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Interrumpir</span>
        </button>

        <button
          type="button"
          onClick={liveMode.pauseLive}
          aria-label="Pausar conversación en vivo"
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-950/60 px-3 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
        >
          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Pausar voz</span>
        </button>

        <span className="px-2 text-[11px] text-cyan-200/90">
          {formatLiveStatusBadge(liveMode)}
        </span>
      </div>
    );
  }

  return (
    <div
      role="toolbar"
      aria-label="Controles de audio de AURA"
      className="flex flex-wrap items-center justify-center gap-2 rounded-full border border-slate-800/90 bg-slate-900/75 px-3 py-2 backdrop-blur-md"
    >
      <button
        type="button"
        onClick={onToggleMute}
        aria-pressed={isMuted}
        aria-label={isMuted ? "Activar sonido de AURA" : "Silenciar voz de AURA"}
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-950/60 px-3 text-xs font-medium text-slate-200 transition hover:border-cyan-500/60 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
      >
        {isMuted ? (
          <VolumeX className="h-4 w-4 text-amber-300" aria-hidden="true" />
        ) : (
          <Volume2 className="h-4 w-4 text-cyan-300" aria-hidden="true" />
        )}
        <span>{isMuted ? "Silenciado" : "Audio activo"}</span>
      </button>

      <button
        type="button"
        onClick={onReplay}
        disabled={isPreparing}
        aria-label="Repetir presentación de AURA"
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-950/60 px-3 text-xs font-medium text-slate-200 transition hover:border-cyan-500/60 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <RotateCcw className={`h-3.5 w-3.5 ${isSpeaking ? "animate-spin" : ""}`} aria-hidden="true" />
        <span>Repetir</span>
      </button>

      {liveMode?.available && (
        <button
          type="button"
          onClick={liveMode.status === "paused" || liveMode.status === "expired" || liveMode.status === "error" ? liveMode.reconnectLive : liveMode.startLive}
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/15 px-3 text-xs font-medium text-cyan-100 transition hover:bg-cyan-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
        >
          <Radio className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
          <span>{liveMode.status === "paused" || liveMode.status === "expired" || liveMode.status === "error" ? "Reanudar voz en vivo" : "Activar voz en vivo"}</span>
        </button>
      )}

      {liveMode?.available ? (
        <span className="px-2 text-[11px] text-slate-400">
          {formatLiveStatusBadge(liveMode)}
        </span>
      ) : voiceStatus ? (
        <span className="px-2 text-[11px] text-slate-400">
          {formatEngineBadge(voiceStatus)}
        </span>
      ) : null}
    </div>
  );
}
