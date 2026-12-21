import type { AuraV2AudioTelemetry, AuraV2VisualState } from "@/domain/models/auraV2";

export interface SpherePalette {
  readonly core: string;
  readonly primary: string;
  readonly secondary: string;
  readonly accent: string;
  readonly halo: string;
  readonly orbitalSpeed: number;
  readonly pulseSpeed: number;
}

export const AURA_V2_STATE_PALETTES: Readonly<Record<AuraV2VisualState, SpherePalette>> = {
  bienvenida: {
    core: "#e0f2fe",
    primary: "#38bdf8",
    secondary: "#0284c7",
    accent: "#22d3ee",
    halo: "rgba(56, 189, 248, 0.28)",
    orbitalSpeed: 0.34,
    pulseSpeed: 1.4,
  },
  hablando: {
    core: "#f0f9ff",
    primary: "#22d3ee",
    secondary: "#0ea5e9",
    accent: "#67e8f9",
    halo: "rgba(34, 211, 238, 0.40)",
    orbitalSpeed: 0.72,
    pulseSpeed: 3.1,
  },
  escuchando: {
    core: "#ecfdf5",
    primary: "#10b981",
    secondary: "#059669",
    accent: "#34d399",
    halo: "rgba(16, 185, 129, 0.36)",
    orbitalSpeed: 0.52,
    pulseSpeed: 2.2,
  },
  analizando: {
    core: "#eef2ff",
    primary: "#6366f1",
    secondary: "#0ea5e9",
    accent: "#a5b4fc",
    halo: "rgba(99, 102, 241, 0.34)",
    orbitalSpeed: 1.55,
    pulseSpeed: 2.6,
  },
  evaluando: {
    core: "#fffbeb",
    primary: "#f59e0b",
    secondary: "#818cf8",
    accent: "#fcd34d",
    halo: "rgba(245, 158, 11, 0.32)",
    orbitalSpeed: 1.05,
    pulseSpeed: 3.6,
  },
  finalizado: {
    core: "#ecfeff",
    primary: "#14b8a6",
    secondary: "#0ea5e9",
    accent: "#5eead4",
    halo: "rgba(20, 184, 166, 0.28)",
    orbitalSpeed: 0.22,
    pulseSpeed: 0.9,
  },
};

export interface SphereAnimState {
  phase: number;
  smoothedLevel: number;
  smoothedBins: number[];
}

interface OrbitParticle {
  readonly radiusRatio: number;
  readonly angleOffset: number;
  readonly speed: number;
  readonly size: number;
  readonly opacity: number;
}

const PARTICLES: readonly OrbitParticle[] = Array.from({ length: 18 }, (_, i) => ({
  radiusRatio: 0.56 + (i % 5) * 0.085,
  angleOffset: (i / 18) * Math.PI * 2,
  speed: (i % 2 === 0 ? 1 : -1) * (0.28 + (i % 4) * 0.11),
  size: 1.2 + (i % 3) * 0.55,
  opacity: 0.28 + (i % 4) * 0.14,
}));

export function createInitialSphereAnimState(): SphereAnimState {
  return {
    phase: 0,
    smoothedLevel: 0,
    smoothedBins: new Array<number>(32).fill(0),
  };
}

function drawArcSegments(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  angle: number,
  count: number,
  gap: number,
  width: number,
  color: string,
  alpha: number,
): void {
  const step = (Math.PI * 2) / count;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  for (let i = 0; i < count; i += 1) {
    const start = angle + i * step + gap * 0.5;
    const end = angle + (i + 1) * step - gap * 0.5;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, start, end);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderAuraV2SphereFrame(
  ctx: CanvasRenderingContext2D,
  size: number,
  dtSeconds: number,
  visualState: AuraV2VisualState,
  telemetry: AuraV2AudioTelemetry,
  anim: SphereAnimState,
  reducedMotion: boolean,
): void {
  const palette = AURA_V2_STATE_PALETTES[visualState];
  const clampedDt = Math.min(0.05, Math.max(0.001, dtSeconds));
  const motionScale = reducedMotion ? 0.15 : 1;

  anim.phase += clampedDt * palette.orbitalSpeed * motionScale;

  // Solo refleja energía real si el audio de salida o el micrófono autorizado emiten señal.
  const hasRealSignal =
    (visualState === "hablando" && telemetry.source === "output") ||
    (visualState === "escuchando" && telemetry.source === "microphone");
  const targetLevel = hasRealSignal ? telemetry.audioLevel : 0;
  anim.smoothedLevel += (targetLevel - anim.smoothedLevel) * (reducedMotion ? 0.35 : 0.2);

  for (let i = 0; i < 32; i += 1) {
    const raw = hasRealSignal && i < telemetry.frequencyBins.length ? telemetry.frequencyBins[i] : 0;
    anim.smoothedBins[i] += (raw - anim.smoothedBins[i]) * 0.24;
  }

  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.44;
  const pulse = reducedMotion
    ? 0.5
    : 0.5 + 0.5 * Math.sin(anim.phase * (palette.pulseSpeed / palette.orbitalSpeed));

  ctx.clearRect(0, 0, size, size);

  // Halo atmosférico profundo
  const haloGrad = ctx.createRadialGradient(cx, cy, maxR * 0.08, cx, cy, maxR * 1.12);
  haloGrad.addColorStop(0, palette.halo);
  haloGrad.addColorStop(0.5, "rgba(15, 23, 42, 0.24)");
  haloGrad.addColorStop(1, "rgba(2, 6, 23, 0)");
  ctx.fillStyle = haloGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, maxR * 1.12, 0, Math.PI * 2);
  ctx.fill();

  // Anillos orbitales sobrios inspirados en HUD académico futurista
  drawArcSegments(ctx, cx, cy, maxR * 0.92, anim.phase * 0.45, 3, 0.38, 1.3, palette.accent, 0.42);
  drawArcSegments(ctx, cx, cy, maxR * 0.80, -anim.phase * 0.72, 6, 0.26, 2.0, palette.primary, 0.65);
  drawArcSegments(ctx, cx, cy, maxR * 0.67, anim.phase * 1.15, 4, 0.5, 1.6, palette.secondary, 0.55);

  // Anillo de procesamiento / razonamiento específico por estado
  if (visualState === "analizando" || visualState === "evaluando") {
    const sweep = anim.phase * (visualState === "analizando" ? 2.4 : 1.7);
    ctx.save();
    ctx.strokeStyle = palette.core;
    ctx.globalAlpha = visualState === "evaluando" ? 0.4 + pulse * 0.45 : 0.72;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * 0.55, sweep, sweep + Math.PI * (visualState === "analizando" ? 0.65 : 1.1));
    ctx.stroke();
    ctx.restore();
  }

  // Corona radial de energía (reactiva a frecuencias reales o respiración mínima en reposo)
  ctx.save();
  ctx.strokeStyle = palette.accent;
  ctx.lineCap = "round";
  ctx.lineWidth = 2.0;
  for (let i = 0; i < 32; i += 1) {
    const angle = (i / 32) * Math.PI * 2 - Math.PI / 2;
    const realEnergy = anim.smoothedBins[i];
    const gentleBase = 0.04 + (reducedMotion ? 0 : 0.025 * Math.sin(anim.phase * 2.2 + i * 0.4));
    const amp = realEnergy > 0.01 ? realEnergy : gentleBase;
    const r0 = maxR * 0.40;
    const r1 = r0 + maxR * (0.03 + amp * 0.16);
    ctx.globalAlpha = 0.26 + amp * 0.68;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.stroke();
  }
  ctx.restore();

  // Partículas orbitales discretas
  ctx.save();
  ctx.fillStyle = palette.accent;
  for (const p of PARTICLES) {
    const a = p.angleOffset + anim.phase * p.speed;
    const r = maxR * p.radiusRatio;
    ctx.globalAlpha = p.opacity * (0.75 + pulse * 0.25);
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Núcleo luminoso central con profundidad
  const coreR = maxR * (0.28 + anim.smoothedLevel * 0.10 + pulse * 0.018);
  const coreGrad = ctx.createRadialGradient(cx - coreR * 0.2, cy - coreR * 0.2, 2, cx, cy, coreR * 1.35);
  coreGrad.addColorStop(0, palette.core);
  coreGrad.addColorStop(0.42, palette.primary);
  coreGrad.addColorStop(0.78, palette.secondary);
  coreGrad.addColorStop(1, "rgba(2, 6, 23, 0)");
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, coreR * 1.35, 0, Math.PI * 2);
  ctx.fill();
}
