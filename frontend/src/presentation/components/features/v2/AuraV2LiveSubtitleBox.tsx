import { Radio } from "lucide-react";

export interface AuraV2LiveSubtitleBoxProps {
  readonly text: string | null;
  readonly isSpeaking?: boolean;
  readonly interrupted?: boolean;
  readonly speakerLabel?: string;
  readonly fallbackPlaceholder?: string;
  readonly compact?: boolean;
}

/**
 * Muestra subtítulos reales incrementales emitidos por Gemini Live, diferenciados
 * claramente de los textos académicos estáticos y preservando interrupciones.
 */
export function AuraV2LiveSubtitleBox({
  text,
  isSpeaking = false,
  interrupted = false,
  speakerLabel = "AURA en vivo",
  fallbackPlaceholder = "Esperando la intervención de AURA…",
  compact = false,
}: AuraV2LiveSubtitleBoxProps) {
  const displayText = text?.trim() || fallbackPlaceholder;
  const isPlaceholder = !text?.trim();

  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full rounded-2xl border border-cyan-400/25 bg-slate-900/60 text-left backdrop-blur-md ${
        compact ? "px-4 py-2.5" : "px-5 py-3"
      }`}
    >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-cyan-300/90">
          <Radio
            className={`h-3 w-3 ${isSpeaking ? "animate-pulse text-cyan-300" : "text-cyan-400/70"}`}
            aria-hidden="true"
          />
          <span>{speakerLabel}</span>
        </span>
        {interrupted && (
          <span className="inline-flex items-center rounded-full border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
            Interrumpida
          </span>
        )}
      </div>
      <p
        className={`leading-relaxed ${
          compact ? "text-xs md:text-sm" : "text-sm md:text-base"
        } ${isPlaceholder ? "italic text-slate-400" : "text-slate-100"}`}
      >
        {displayText}
      </p>
    </div>
  );
}
