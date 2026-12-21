import { RotateCcw, Volume2, VolumeX } from "lucide-react";
import type { AuraV2VoicePlaybackStatus } from "@/domain/models/auraV2";

export interface AuraV2ControlDockProps {
  isMuted: boolean;
  isSpeaking: boolean;
  isPreparing: boolean;
  voiceStatus: AuraV2VoicePlaybackStatus | null;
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

export function AuraV2ControlDock({
  isMuted,
  isSpeaking,
  isPreparing,
  voiceStatus,
  onToggleMute,
  onReplay,
}: AuraV2ControlDockProps) {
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

      {voiceStatus && (
        <span className="px-2 text-[11px] text-slate-400">
          {formatEngineBadge(voiceStatus)}
        </span>
      )}
    </div>
  );
}
