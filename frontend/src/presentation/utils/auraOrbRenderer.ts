import type { DefenseState } from "@/domain/models/defense";

export type RgbTuple = readonly [number, number, number];

export interface OrbPalette {
  core: RgbTuple;
  mid: RgbTuple;
  highlight: RgbTuple;
  accent: RgbTuple;
  speed: number;
}

export interface OrbFrameInput {
  state: DefenseState;
  audioLevel: number;
  frequencyBins: ReadonlyArray<number>;
  pointerX: number;
  pointerY: number;
  isHovered: boolean;
}

export interface OrbAnimState {
  phase: number;
  audioLevel: number;
  hoverStrength: number;
  pointerX: number;
  pointerY: number;
  core: [number, number, number];
  mid: [number, number, number];
  highlight: [number, number, number];
  accent: [number, number, number];
  speed: number;
}

const STATE_PALETTES: Record<DefenseState, OrbPalette> = {
  AURA_SPEAKING: { core: [14, 116, 214], mid: [56, 189, 248], highlight: [224, 242, 254], accent: [103, 232, 249], speed: 1.35 },
  LISTENING_STUDENT: { core: [4, 120, 87], mid: [16, 185, 129], highlight: [209, 250, 229], accent: [45, 212, 191], speed: 1.15 },
  EVALUATING_TURN: { core: [55, 48, 163], mid: [99, 102, 241], highlight: [224, 231, 255], accent: [167, 139, 250], speed: 2.0 },
  PREPARING: { core: [67, 56, 202], mid: [79, 124, 246], highlight: [224, 242, 254], accent: [165, 180, 252], speed: 1.85 },
  COMPLETED: { core: [5, 150, 105], mid: [56, 189, 248], highlight: [236, 253, 245], accent: [110, 231, 183], speed: 0.6 },
};

const HOVER_TINT = {
  mid: [139, 92, 246] as RgbTuple,
  accent: [45, 212, 191] as RgbTuple,
  highlight: [254, 243, 199] as RgbTuple,
};

function rgba(rgb: readonly [number, number, number], alpha: number): string {
  return `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${alpha.toFixed(3)})`;
}

function lerp(current: number, target: number, factor: number): number {
  return current + (target - current) * factor;
}

function lerpRgb(current: [number, number, number], target: RgbTuple, factor: number): void {
  current[0] = lerp(current[0], target[0], factor);
  current[1] = lerp(current[1], target[1], factor);
  current[2] = lerp(current[2], target[2], factor);
}

function blendColor(base: readonly [number, number, number], tint: RgbTuple, t: number): RgbTuple {
  return [lerp(base[0], tint[0], t), lerp(base[1], tint[1], t), lerp(base[2], tint[2], t)];
}

export function createInitialOrbAnimState(initialState: DefenseState): OrbAnimState {
  const p = STATE_PALETTES[initialState];
  return {
    phase: 0,
    audioLevel: 0,
    hoverStrength: 0,
    pointerX: 0,
    pointerY: 0,
    core: [...p.core],
    mid: [...p.mid],
    highlight: [...p.highlight],
    accent: [...p.accent],
    speed: p.speed,
  };
}

function buildOrganicPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseRadius: number,
  anim: OrbAnimState,
  bins: ReadonlyArray<number>,
): void {
  const points = 92;
  const pointerAngle = Math.atan2(anim.pointerY, anim.pointerX);
  const pointerDist = Math.min(1, Math.hypot(anim.pointerX, anim.pointerY));
  const ph = anim.phase;

  ctx.beginPath();
  for (let i = 0; i <= points; i += 1) {
    const angle = (i / points) * Math.PI * 2;
    const binEnergy = bins.length > 0 ? bins[i % Math.min(24, bins.length)] : 0;
    const waveA = Math.sin(angle * 3 + ph * 1.4) * (0.016 + anim.audioLevel * 0.045);
    const waveB = Math.cos(angle * 5 - ph * 1.9) * (0.011 + anim.audioLevel * 0.028);
    const waveC = Math.sin(angle * 7 + ph * 2.5) * (0.006 + binEnergy * 0.022);
    const hoverPull =
      anim.hoverStrength *
      (0.018 + 0.032 * pointerDist) *
      Math.pow(Math.max(0, Math.cos(angle - pointerAngle)), 2);

    const r = baseRadius * (1 + waveA + waveB + waveC + hoverPull);
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawCloudLayer(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  innerColor: string,
  outerColor: string,
): void {
  const grad = ctx.createRadialGradient(x, y, radius * 0.05, x, y, radius);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(0.55, outerColor);
  grad.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

export function stepAndDrawAuraOrb(
  ctx: CanvasRenderingContext2D,
  size: number,
  dtSeconds: number,
  input: OrbFrameInput,
  anim: OrbAnimState,
): void {
  const dt = Math.min(0.05, Math.max(0.001, dtSeconds));
  const colorLerp = 1 - Math.exp(-5.5 * dt);
  const motionLerp = 1 - Math.exp(-9.0 * dt);

  const target = STATE_PALETTES[input.state];
  lerpRgb(anim.core, target.core, colorLerp);
  lerpRgb(anim.mid, target.mid, colorLerp);
  lerpRgb(anim.highlight, target.highlight, colorLerp);
  lerpRgb(anim.accent, target.accent, colorLerp);
  anim.speed = lerp(anim.speed, target.speed, colorLerp);

  anim.audioLevel = lerp(anim.audioLevel, input.audioLevel, 1 - Math.exp(-12 * dt));
  anim.hoverStrength = lerp(anim.hoverStrength, input.isHovered ? 1 : 0, motionLerp);
  anim.pointerX = lerp(anim.pointerX, input.isHovered ? input.pointerX : 0, motionLerp);
  anim.pointerY = lerp(anim.pointerY, input.isHovered ? input.pointerY : 0, motionLerp);
  anim.phase += dt * anim.speed * (1 + anim.hoverStrength * 0.45 + anim.audioLevel * 0.8);

  const activeMid = blendColor(anim.mid, HOVER_TINT.mid, anim.hoverStrength * 0.38);
  const activeAccent = blendColor(anim.accent, HOVER_TINT.accent, anim.hoverStrength * 0.42);
  const activeHigh = blendColor(anim.highlight, HOVER_TINT.highlight, anim.hoverStrength * 0.3);

  const pullShift = size * 0.032 * anim.hoverStrength;
  const cx = size * 0.5 + anim.pointerX * pullShift;
  const cy = size * 0.5 + anim.pointerY * pullShift;
  const baseRadius = size * (0.34 + anim.audioLevel * 0.042 + anim.hoverStrength * 0.015);

  ctx.clearRect(0, 0, size, size);
  drawCloudLayer(
    ctx,
    cx,
    cy,
    baseRadius * 1.42,
    rgba(activeMid, 0.24 + anim.audioLevel * 0.14),
    rgba(activeAccent, 0.09 + anim.hoverStrength * 0.06),
  );

  ctx.save();
  buildOrganicPath(ctx, cx, cy, baseRadius, anim, input.frequencyBins);
  ctx.clip();

  const baseFill = ctx.createRadialGradient(
    cx - baseRadius * 0.25, cy - baseRadius * 0.28, baseRadius * 0.1, cx, cy, baseRadius * 1.15,
  );
  baseFill.addColorStop(0, rgba(activeMid, 0.96));
  baseFill.addColorStop(0.65, rgba(anim.core, 0.96));
  baseFill.addColorStop(1, rgba(anim.core, 1));
  ctx.fillStyle = baseFill;
  ctx.fillRect(0, 0, size, size);

  const p = anim.phase;
  const clouds = [
    { ox: Math.cos(p * 0.9) * 0.34, oy: Math.sin(p * 1.1) * 0.3, r: 0.78, c1: rgba(activeAccent, 0.72), c2: rgba(activeMid, 0.28) },
    { ox: Math.sin(p * 1.3 + 1.4) * 0.36, oy: Math.cos(p * 0.85) * 0.34, r: 0.7, c1: rgba(activeHigh, 0.65), c2: rgba(activeAccent, 0.2) },
    { ox: Math.cos(p * 1.5 + 3.1) * 0.3, oy: Math.sin(p * 1.4 + 2.2) * 0.32, r: 0.65, c1: rgba(activeMid, 0.68), c2: rgba(anim.core, 0.18) },
    { ox: Math.sin(p * 0.7 + 4.3) * 0.26, oy: Math.cos(p * 1.6 + 0.9) * 0.28, r: 0.6, c1: rgba(activeAccent, 0.56), c2: rgba(activeHigh, 0.16) },
    { ox: anim.pointerX * 0.28, oy: anim.pointerY * 0.28, r: 0.56, c1: rgba(activeHigh, 0.55 + anim.hoverStrength * 0.22), c2: rgba(activeAccent, 0.18) },
  ];
  for (const l of clouds) {
    drawCloudLayer(ctx, cx + l.ox * baseRadius, cy + l.oy * baseRadius, baseRadius * l.r, l.c1, l.c2);
  }

  const specX = cx + (-0.28 + anim.pointerX * 0.18) * baseRadius;
  const specY = cy + (-0.34 + anim.pointerY * 0.18) * baseRadius;
  drawCloudLayer(ctx, specX, specY, baseRadius * 0.58, "rgba(255, 255, 255, 0.72)", rgba(activeHigh, 0.22));
  ctx.restore();

  ctx.save();
  buildOrganicPath(ctx, cx, cy, baseRadius, anim, input.frequencyBins);
  ctx.strokeStyle = rgba(activeHigh, 0.72 + anim.hoverStrength * 0.2);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
}
