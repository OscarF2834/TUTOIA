export interface AuraV2VadConfig {
  readonly speechRmsThreshold: number;
  readonly minSpeechMs: number;
  readonly pauseToleranceMs: number;
  readonly silenceTimeoutMs: number;
  readonly maxDurationSeconds: number;
  readonly minAudioBytes: number;
}

export const DEFAULT_AURA_V2_VAD_CONFIG: AuraV2VadConfig = {
  speechRmsThreshold: 0.022,
  minSpeechMs: 900,
  pauseToleranceMs: 1200,
  silenceTimeoutMs: 6000,
  maxDurationSeconds: 180,
  minAudioBytes: 1024,
};

export interface AuraV2VadState {
  readonly activeSpeechMs: number;
  readonly silenceMs: number;
  readonly hasSpoken: boolean;
}

export interface AuraV2VadTickResult {
  readonly nextState: AuraV2VadState;
  readonly silenceCountdownMs: number | null;
  readonly shouldAutoStopOnSilence: boolean;
  readonly maxDurationReached: boolean;
}

export function createInitialVadState(): AuraV2VadState {
  return { activeSpeechMs: 0, silenceMs: 0, hasSpoken: false };
}

export function evaluateVadTick(
  state: AuraV2VadState,
  rms: number,
  dtMs: number,
  elapsedMs: number,
  autoStopOnSilence: boolean,
  config: AuraV2VadConfig = DEFAULT_AURA_V2_VAD_CONFIG,
): AuraV2VadTickResult {
  const safeDt = Math.max(0, dtMs);
  const maxDurationReached = elapsedMs >= config.maxDurationSeconds * 1000;

  let activeSpeechMs = state.activeSpeechMs;
  let silenceMs = state.silenceMs;

  if (rms >= config.speechRmsThreshold) {
    activeSpeechMs += safeDt;
    silenceMs = 0;
  } else {
    silenceMs += safeDt;
  }

  const hasSpoken = state.hasSpoken || activeSpeechMs >= config.minSpeechMs;
  const sustainedSilenceMs = hasSpoken ? Math.max(0, silenceMs - config.pauseToleranceMs) : 0;

  const silenceCountdownMs =
    autoStopOnSilence && hasSpoken && silenceMs >= config.pauseToleranceMs
      ? Math.max(0, config.silenceTimeoutMs - sustainedSilenceMs)
      : null;

  const shouldAutoStopOnSilence =
    autoStopOnSilence && hasSpoken && sustainedSilenceMs >= config.silenceTimeoutMs;

  return {
    nextState: { activeSpeechMs, silenceMs, hasSpoken },
    silenceCountdownMs,
    shouldAutoStopOnSilence,
    maxDurationReached,
  };
}
