import type {
  AuraV2AudioTelemetry,
  AuraV2SpeechPayload,
  AuraV2VoiceEngine,
  AuraV2VoicePlaybackStatus,
} from "@/domain/models/auraV2";
import { IDLE_AURA_V2_TELEMETRY } from "@/domain/models/auraV2";
import { selectPreferredBrowserVoice } from "@/infrastructure/audio/browserVoiceProbe";

const BIN_COUNT = 32;
const FADE_SECONDS = 0.03;

export interface PlaybackEngineCallbacks {
  readonly onTelemetry: (telemetry: AuraV2AudioTelemetry) => void;
  readonly onPlaybackStart: (status: AuraV2VoicePlaybackStatus) => void;
}

function classifyEngine(modelUsed: string): AuraV2VoiceEngine {
  const lower = modelUsed.toLowerCase();
  if (lower.includes("edge")) return "edge";
  if (lower.includes("gemini")) return "gemini-opt-in";
  return "browser";
}

export class AuraV2PlaybackEngine {
  private activeSource: AudioBufferSourceNode | null = null;
  private activeGain: GainNode | null = null;
  private telemetryRafId: number | null = null;

  setGainMuted(audioCtx: AudioContext | null, muted: boolean): void {
    if (this.activeGain && audioCtx) {
      try {
        this.activeGain.gain.setValueAtTime(muted ? 0.0001 : 1, audioCtx.currentTime);
      } catch {
        // Nodo desconectado durante transición
      }
    }
    if (muted && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  stop(onTelemetry?: (t: AuraV2AudioTelemetry) => void): void {
    this.stopTelemetryLoop();
    this.teardownActiveNodes();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    onTelemetry?.(IDLE_AURA_V2_TELEMETRY);
  }

  async playDecodedBlob(
    audioCtx: AudioContext,
    payload: AuraV2SpeechPayload,
    muted: boolean,
    isStale: () => boolean,
    callbacks: PlaybackEngineCallbacks,
  ): Promise<void> {
    const decoded = await audioCtx.decodeAudioData(await payload.blob.arrayBuffer());
    if (isStale()) return;

    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;

    const gainNode = audioCtx.createGain();
    const now = audioCtx.currentTime;
    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.linearRampToValueAtTime(muted ? 0.0001 : 1, now + FADE_SECONDS);

    const source = audioCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(gainNode);
    gainNode.connect(analyser);
    analyser.connect(audioCtx.destination);
    this.activeSource = source;
    this.activeGain = gainNode;

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    await new Promise<void>((resolve) => {
      const tick = () => {
        if (isStale() || this.activeSource !== source) return;
        analyser.getByteFrequencyData(freqData);
        const bins = new Array<number>(BIN_COUNT);
        let sum = 0;
        for (let i = 0; i < BIN_COUNT; i += 1) {
          const val = i < freqData.length ? freqData[i] / 255 : 0;
          bins[i] = val;
          sum += val;
        }
        callbacks.onTelemetry({
          audioLevel: Math.min(1, (sum / BIN_COUNT) * 1.75),
          frequencyBins: bins,
          source: "output",
        });
        this.telemetryRafId = window.requestAnimationFrame(tick);
      };

      source.onended = () => {
        this.stopTelemetryLoop();
        if (this.activeSource === source) this.teardownActiveNodes();
        callbacks.onTelemetry(IDLE_AURA_V2_TELEMETRY);
        resolve();
      };

      callbacks.onPlaybackStart({
        engine: classifyEngine(payload.modelUsed),
        modelUsed: payload.modelUsed || "edge-tts",
        fallbackReason: payload.fallbackReason,
        voiceName: payload.modelUsed.includes(":") ? payload.modelUsed.split(":")[1] ?? null : null,
        isLocalBrowserVoice: false,
      });
      source.start(now);
      this.telemetryRafId = window.requestAnimationFrame(tick);
    });
  }

  async playBrowserSpeech(
    text: string,
    muted: boolean,
    isStale: () => boolean,
    callbacks: PlaybackEngineCallbacks,
  ): Promise<boolean> {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
    const voice = selectPreferredBrowserVoice();
    return new Promise<boolean>((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = voice?.lang || "es-CO";
      utterance.rate = 0.96;
      utterance.volume = muted ? 0 : 1;
      if (voice) utterance.voice = voice;

      const finish = (ok: boolean) => {
        this.stopTelemetryLoop();
        callbacks.onTelemetry(IDLE_AURA_V2_TELEMETRY);
        resolve(ok);
      };
      utterance.onend = () => finish(true);
      utterance.onerror = () => finish(false);

      callbacks.onPlaybackStart({
        engine: "browser",
        modelUsed: "browser-speech-synthesis",
        fallbackReason: "edge_unavailable",
        voiceName: voice?.name ?? "Voz predeterminada del navegador",
        isLocalBrowserVoice: voice ? voice.localService : null,
      });
      callbacks.onTelemetry({
        audioLevel: 0.14,
        frequencyBins: new Array<number>(BIN_COUNT).fill(0.08),
        source: "output",
      });
      if (isStale()) {
        finish(false);
        return;
      }
      window.speechSynthesis.speak(utterance);
    });
  }

  private stopTelemetryLoop(): void {
    if (this.telemetryRafId !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(this.telemetryRafId);
      this.telemetryRafId = null;
    }
  }

  private teardownActiveNodes(): void {
    if (this.activeSource) {
      this.activeSource.onended = null;
      try {
        this.activeSource.stop();
      } catch {
        // Fuente ya detenida
      }
      try {
        this.activeSource.disconnect();
      } catch {
        // Ya desconectada
      }
      this.activeSource = null;
    }
    if (this.activeGain) {
      try {
        this.activeGain.disconnect();
      } catch {
        // Ya desconectada
      }
      this.activeGain = null;
    }
  }
}
