import { useEffect, useRef, type MutableRefObject } from "react";
import type { AuraV2AudioTelemetry, AuraV2VisualState } from "@/domain/models/auraV2";
import { AURA_V2_VISUAL_LABELS } from "@/domain/rules/auraV2Scripts";
import {
  createInitialSphereAnimState,
  renderAuraV2SphereFrame,
} from "@/presentation/utils/auraV2SphereRenderer";

export interface AuraV2SphereProps {
  visualState: AuraV2VisualState;
  telemetryRef: MutableRefObject<AuraV2AudioTelemetry>;
  statusLabelOverride?: string;
  statusSubtitleOverride?: string;
  className?: string;
}

export function AuraV2Sphere({
  visualState,
  telemetryRef,
  statusLabelOverride,
  statusSubtitleOverride,
  className = "",
}: AuraV2SphereProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<AuraV2VisualState>(visualState);
  const animRef = useRef(createInitialSphereAnimState());
  stateRef.current = visualState;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery?.matches ?? false;
    let tabHidden = document.hidden;
    let rafId = 0;
    let lastMs = performance.now();

    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      const cssSize = Math.max(220, Math.min(rect.width || 320, rect.height || 320));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.round(cssSize * dpr);
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px;
        canvas.height = px;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return cssSize;
    };

    const drawSingleFrame = (now: number) => {
      const dt = (now - lastMs) / 1000;
      lastMs = now;
      const cssSize = syncCanvasSize();
      renderAuraV2SphereFrame(
        ctx,
        cssSize,
        dt,
        stateRef.current,
        telemetryRef.current,
        animRef.current,
        reducedMotion,
      );
    };

    const loop = (now: number) => {
      if (tabHidden) {
        rafId = 0;
        return;
      }
      drawSingleFrame(now);
      rafId = window.requestAnimationFrame(loop);
    };

    const startLoop = () => {
      if (rafId !== 0 || tabHidden) return;
      lastMs = performance.now();
      rafId = window.requestAnimationFrame(loop);
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onVisibilityChange = () => {
      tabHidden = document.hidden;
      if (tabHidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    const onMotionChange = (event: MediaQueryListEvent) => {
      reducedMotion = event.matches;
      if (reducedMotion) drawSingleFrame(performance.now());
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    motionQuery?.addEventListener("change", onMotionChange);
    drawSingleFrame(performance.now());
    startLoop();

    return () => {
      stopLoop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      motionQuery?.removeEventListener("change", onMotionChange);
    };
  }, [telemetryRef]);

  const descriptor = AURA_V2_VISUAL_LABELS[visualState];
  const activeLabel = statusLabelOverride ?? descriptor.label;
  const activeSubtitle = statusSubtitleOverride ?? descriptor.subtitle;

  return (
    <div className={`relative flex flex-col items-center justify-center ${className}`}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Esfera interactiva AURA: ${activeLabel}`}
        className="h-52 w-52 sm:h-60 sm:w-60 md:h-64 md:w-64"
      />
      <div aria-live="polite" className="mt-2 text-center">
        <p className="text-sm font-medium tracking-wide text-cyan-200">{activeLabel}</p>
        <p className="mt-0.5 text-xs text-slate-400">{activeSubtitle}</p>
      </div>
    </div>
  );
}
