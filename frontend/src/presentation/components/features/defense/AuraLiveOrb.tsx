import { useEffect, useRef, type PointerEvent } from "react";
import type { DefenseState } from "@/domain/models/defense";
import type { AvatarStageProps } from "@/domain/ports/avatarStageProps";
import { cn } from "@/presentation/components/ui/cn";
import {
  createInitialOrbAnimState,
  stepAndDrawAuraOrb,
  type OrbAnimState,
} from "@/presentation/utils/auraOrbRenderer";

const STATE_DOT_CLASS: Record<DefenseState, string> = {
  AURA_SPEAKING: "bg-sky-500",
  LISTENING_STUDENT: "bg-emerald-600",
  EVALUATING_TURN: "bg-indigo-500",
  PREPARING: "bg-indigo-400",
  COMPLETED: "bg-emerald-500",
};

export function AuraLiveOrb({
  state,
  audioLevel,
  frequencyBins,
  statusLabel,
  subLabel,
}: AvatarStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const telemetryRef = useRef({ state, audioLevel, frequencyBins });
  const pointerRef = useRef({ x: 0, y: 0, hovered: false });
  const animRef = useRef<OrbAnimState>(createInitialOrbAnimState(state));

  telemetryRef.current = { state, audioLevel, frequencyBins };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    let rafId = 0;
    let lastMs = performance.now();

    const render = (now: number) => {
      const dtSeconds = (now - lastMs) / 1000;
      lastMs = now;

      const rect = canvas.getBoundingClientRect();
      const cssSize = Math.max(200, Math.min(rect.width || 256, rect.height || 256));
      const dpr = window.devicePixelRatio || 1;
      const targetPixelSize = Math.round(cssSize * dpr);

      if (canvas.width !== targetPixelSize || canvas.height !== targetPixelSize) {
        canvas.width = targetPixelSize;
        canvas.height = targetPixelSize;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const telemetry = telemetryRef.current;
      const pointer = pointerRef.current;

      stepAndDrawAuraOrb(
        ctx,
        cssSize,
        dtSeconds,
        {
          state: telemetry.state,
          audioLevel: telemetry.audioLevel,
          frequencyBins: telemetry.frequencyBins,
          pointerX: pointer.x,
          pointerY: pointer.y,
          isHovered: pointer.hovered,
        },
        animRef.current,
      );
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const updatePointerCoords = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    pointerRef.current.x = Math.max(-1, Math.min(1, nx));
    pointerRef.current.y = Math.max(-1, Math.min(1, ny));
  };

  return (
    <div className="flex h-full flex-col items-center justify-between rounded-2xl border border-slate-200 bg-gradient-to-b from-white via-slate-50/70 to-sky-50/40 p-5 shadow-sm">
      <div className="flex flex-1 items-center justify-center py-2">
        <canvas
          ref={canvasRef}
          aria-label={`Presencia interactiva de AURA: ${statusLabel}`}
          title={statusLabel}
          onPointerEnter={(e) => {
            pointerRef.current.hovered = true;
            updatePointerCoords(e);
          }}
          onPointerMove={updatePointerCoords}
          onPointerLeave={() => {
            pointerRef.current.hovered = false;
            pointerRef.current.x = 0;
            pointerRef.current.y = 0;
          }}
          className="h-60 w-60 cursor-pointer touch-none sm:h-64 sm:w-64"
        />
      </div>

      <div
        aria-live="polite"
        className="w-full border-t border-slate-200/80 pt-3 text-center"
      >
        <div className="inline-flex items-center justify-center gap-2 text-sm font-semibold text-slate-800">
          <span
            className={cn("h-2.5 w-2.5 rounded-full transition-colors", STATE_DOT_CLASS[state])}
            aria-hidden="true"
          />
          <span>{statusLabel}</span>
        </div>
        {subLabel && <p className="mt-0.5 text-xs text-slate-500">{subLabel}</p>}
      </div>
    </div>
  );
}
