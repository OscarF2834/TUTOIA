import type { AuraV2AudioTelemetry } from "@/domain/models/auraV2";
import { IDLE_AURA_V2_TELEMETRY } from "@/domain/models/auraV2";

export const LIVE_INPUT_SAMPLE_RATE = 16000;
export const LIVE_OUTPUT_SAMPLE_RATE = 24000;
export const DEFAULT_LIVE_SILENCE_DURATION_MS = 1800;

export interface LiveAudioEngineOptions {
  readonly silenceDurationMs?: number;
}

export interface LiveAudioEngineCallbacks {
  onMicPcmChunk: (base64Pcm16k: string) => void;
  onUserSpeechStart: () => void;
  onUserSpeechEnd: () => void;
  onClientBargeIn: () => void;
  onFirstAudioPlayed: () => void;
  onTelemetry: (telemetry: AuraV2AudioTelemetry) => void;
  onError: (message: string) => void;
}

export function computeFloat32Rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / samples.length);
}

/** Submuestrea audio Float32 mono a PCM Int16 little-endian de 16 kHz. */
export function downsampleFloat32ToInt16Pcm(
  input: Float32Array,
  sourceSampleRate: number,
  targetSampleRate = LIVE_INPUT_SAMPLE_RATE,
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (sourceSampleRate <= targetSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out;
}

export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

export function int16ToFloat32(pcm: Int16Array): Float32Array {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i += 1) {
    out[i] = pcm[i] / 32768;
  }
  return out;
}

/**
 * Motor WebAudio bidireccional para AURA Live:
 * - Captura continua de micrófono en PCM 16 kHz mono con VAD y barge-in.
 * - Reproducción progresiva en streaming de PCM 24 kHz con cancelación instantánea.
 */
export class AuraV2LiveAudioEngine {
  private readonly callbacks: LiveAudioEngineCallbacks;
  private audioCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentSink: GainNode | null = null;
  private outputGain: GainNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private muted = false;
  private disposed = false;
  private rafId = 0;
  private awaitingFirstPlayedChunk = true;
  private micLevel = 0;
  private userSpeaking = false;
  private voiceFrames = 0;
  private silenceElapsedMs = 0;

  private readonly speechThreshold = 0.022;
  private readonly bargeInFramesThreshold = 3;
  private readonly silenceDurationMs: number;

  constructor(callbacks: LiveAudioEngineCallbacks, options?: LiveAudioEngineOptions) {
    this.callbacks = callbacks;
    const rawSilence = options?.silenceDurationMs ?? DEFAULT_LIVE_SILENCE_DURATION_MS;
    this.silenceDurationMs = Math.max(500, Math.min(5000, Math.round(rawSilence)));
  }

  async start(): Promise<void> {
    if (this.disposed) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("El navegador no soporta captura de micrófono (getUserMedia).");
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error("El navegador no soporta WebAudio API.");
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    if (this.disposed) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    this.micStream = stream;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    this.audioCtx = ctx;

    this.outputGain = ctx.createGain();
    this.outputGain.gain.value = 1.0;
    this.outputAnalyser = ctx.createAnalyser();
    this.outputAnalyser.fftSize = 128;
    this.outputAnalyser.smoothingTimeConstant = 0.72;
    this.outputGain.connect(this.outputAnalyser);
    this.outputAnalyser.connect(ctx.destination);

    this.micSource = ctx.createMediaStreamSource(stream);
    this.processorNode = ctx.createScriptProcessor(2048, 1, 1);
    this.silentSink = ctx.createGain();
    this.silentSink.gain.value = 0;

    this.processorNode.onaudioprocess = (event) => {
      if (this.disposed || this.muted) {
        this.micLevel = 0;
        return;
      }
      const channelData = event.inputBuffer.getChannelData(0);
      const rms = computeFloat32Rms(channelData);
      this.micLevel = Math.min(1, rms * 6.5);
      const frameDurationMs = (channelData.length / (ctx.sampleRate || 48000)) * 1000;
      this.evaluateVad(rms, frameDurationMs);

      const pcm16 = downsampleFloat32ToInt16Pcm(channelData, ctx.sampleRate, LIVE_INPUT_SAMPLE_RATE);
      if (pcm16.length > 0) {
        this.callbacks.onMicPcmChunk(int16ToBase64(pcm16));
      }
    };

    this.micSource.connect(this.processorNode);
    this.processorNode.connect(this.silentSink);
    this.silentSink.connect(ctx.destination);

    stream.getTracks().forEach((track) => {
      track.onended = () => {
        if (!this.disposed) {
          this.callbacks.onError("El micrófono se desconectó durante la sesión en vivo.");
        }
      };
    });

    this.startTelemetryLoop();
  }

  private evaluateVad(rms: number, frameDurationMs = 42.67): void {
    if (rms >= this.speechThreshold) {
      this.voiceFrames += 1;
      // Cancela de inmediato cualquier cierre pendiente si el estudiante retoma la palabra.
      this.silenceElapsedMs = 0;
      if (!this.userSpeaking && this.voiceFrames >= 2) {
        this.userSpeaking = true;
        this.callbacks.onUserSpeechStart();
      }
      if (this.activeSources.size > 0 && this.voiceFrames >= this.bargeInFramesThreshold) {
        this.interruptPlayback();
        this.callbacks.onClientBargeIn();
      }
      return;
    }

    this.voiceFrames = 0;
    if (this.userSpeaking) {
      this.silenceElapsedMs += Math.max(1, frameDurationMs);
      if (this.silenceElapsedMs >= this.silenceDurationMs) {
        this.userSpeaking = false;
        this.silenceElapsedMs = 0;
        this.callbacks.onUserSpeechEnd();
      }
    }
  }

  enqueuePcm24k(base64Pcm: string, sampleRate = LIVE_OUTPUT_SAMPLE_RATE): void {
    if (this.disposed || !this.audioCtx || !this.outputGain) return;
    const pcm16 = base64ToInt16(base64Pcm);
    if (pcm16.length === 0) return;

    const floatSamples = int16ToFloat32(pcm16);
    const buffer = this.audioCtx.createBuffer(1, floatSamples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(floatSamples), 0);

    const source = this.audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.outputGain);

    const now = this.audioCtx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextPlayTime);
    this.nextPlayTime = startAt + buffer.duration;
    this.activeSources.add(source);

    if (this.awaitingFirstPlayedChunk) {
      this.awaitingFirstPlayedChunk = false;
      this.callbacks.onFirstAudioPlayed();
    }

    source.onended = () => {
      this.activeSources.delete(source);
      source.disconnect();
      if (this.activeSources.size === 0 && this.audioCtx && this.nextPlayTime <= this.audioCtx.currentTime + 0.05) {
        this.nextPlayTime = 0;
      }
    };
    source.start(startAt);
  }

  markNewModelTurn(): void {
    this.awaitingFirstPlayedChunk = true;
  }

  interruptPlayback(): void {
    for (const source of Array.from(this.activeSources)) {
      try {
        source.stop();
      } catch {
        // Ignorar nodos ya finalizados
      }
      source.disconnect();
      this.activeSources.delete(source);
    }
    this.nextPlayTime = 0;
    this.awaitingFirstPlayedChunk = true;
  }

  isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.micLevel = 0;
      this.userSpeaking = false;
      this.voiceFrames = 0;
      this.silenceElapsedMs = 0;
    }
  }

  private startTelemetryLoop(): void {
    const binsBuffer = this.outputAnalyser
      ? new Uint8Array(this.outputAnalyser.frequencyBinCount)
      : new Uint8Array(32);

    const tick = () => {
      if (this.disposed) return;
      if (this.activeSources.size > 0 && this.outputAnalyser) {
        this.outputAnalyser.getByteFrequencyData(binsBuffer);
        const normalizedBins: number[] = [];
        let sum = 0;
        for (let i = 0; i < 32; i += 1) {
          const v = (binsBuffer[i] ?? 0) / 255;
          normalizedBins.push(v);
          sum += v;
        }
        this.callbacks.onTelemetry({
          audioLevel: Math.min(1, (sum / 32) * 1.8),
          frequencyBins: normalizedBins,
          source: "output",
        });
      } else if (this.micLevel > 0.02) {
        const micBins = Array.from({ length: 32 }, (_, idx) =>
          Math.max(0, Math.min(1, this.micLevel * (0.65 + 0.35 * Math.sin(idx * 0.45)))),
        );
        this.callbacks.onTelemetry({
          audioLevel: this.micLevel,
          frequencyBins: micBins,
          source: "microphone",
        });
      } else {
        this.callbacks.onTelemetry(IDLE_AURA_V2_TELEMETRY);
      }
      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== 0) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.interruptPlayback();
    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
      this.processorNode.disconnect();
      this.processorNode = null;
    }
    if (this.micSource) {
      this.micSource.disconnect();
      this.micSource = null;
    }
    if (this.silentSink) {
      this.silentSink.disconnect();
      this.silentSink = null;
    }
    if (this.outputGain) {
      this.outputGain.disconnect();
      this.outputGain = null;
    }
    if (this.outputAnalyser) {
      this.outputAnalyser.disconnect();
      this.outputAnalyser = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    this.callbacks.onTelemetry(IDLE_AURA_V2_TELEMETRY);
  }
}
