import {
  IDLE_AURA_V2_TELEMETRY,
  type AuraV2AudioTelemetry,
} from "@/domain/models/auraV2";
import {
  createInitialVadState,
  DEFAULT_AURA_V2_VAD_CONFIG,
  evaluateVadTick,
  type AuraV2VadConfig,
  type AuraV2VadState,
} from "@/domain/rules/auraV2VadRules";
import { normalizeRecordedAudioForBackend } from "@/infrastructure/audio/wavEncoder";

export type MicCaptureErrorCode = "unsupported" | "denied" | "unavailable" | "empty" | "processing";

export interface V2MicFrame {
  readonly telemetry: AuraV2AudioTelemetry;
  readonly elapsedSeconds: number;
  readonly hasSpoken: boolean;
  readonly silenceCountdownMs: number | null;
}

export interface V2CapturedAudio {
  readonly blob: Blob;
  readonly filename: string;
  readonly durationSeconds: number;
  readonly sizeBytes: number;
}

export interface V2MicCallbacks {
  readonly onFrame: (frame: V2MicFrame) => void;
  readonly onProcessing: () => void;
  readonly onCaptured: (audio: V2CapturedAudio) => void;
  readonly onError: (code: MicCaptureErrorCode, message: string) => void;
}

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
  "audio/mp4",
];

function selectMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  return MIME_CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c)) ?? "";
}

function classifyMicError(err: unknown): { code: MicCaptureErrorCode; message: string } {
  const name = err instanceof DOMException || err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return { code: "denied", message: "Permiso de micrófono denegado. Habilítalo en tu navegador e intenta nuevamente." };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return { code: "unavailable", message: "No se detectó un micrófono disponible en este equipo." };
  }
  return { code: "unavailable", message: "No fue posible acceder al micrófono en este momento." };
}

export class AuraV2MicRecorderAdapter {
  private readonly config: AuraV2VadConfig;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private audioCtx: AudioContext | null = null;
  private rafId: number | null = null;
  private chunks: Blob[] = [];
  private callbacks: V2MicCallbacks | null = null;
  private stopIntent: "finish" | "cancel" = "cancel";
  private autoStopOnSilence = true;
  private vadState: AuraV2VadState = createInitialVadState();
  private startedAtMs = 0;
  private lastTickMs = 0;
  private activeMimeType = "audio/webm";
  private disposed = false;

  constructor(config: AuraV2VadConfig = DEFAULT_AURA_V2_VAD_CONFIG) {
    this.config = config;
  }

  get isRecording(): boolean {
    return this.recorder?.state === "recording";
  }

  setAutoStopOnSilence(enabled: boolean): void {
    this.autoStopOnSilence = enabled;
  }

  async start(callbacks: V2MicCallbacks, autoStopOnSilence = true): Promise<boolean> {
    if (this.disposed) return false;
    this.cancel();
    this.callbacks = callbacks;
    this.autoStopOnSilence = autoStopOnSilence;

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      callbacks.onError("unsupported", "Tu navegador no soporta grabación local de audio.");
      return false;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      const classified = classifyMicError(err);
      callbacks.onError(classified.code, classified.message);
      return false;
    }

    if (this.disposed) {
      this.releaseStream();
      return false;
    }
    this.launchRecorder();
    return true;
  }

  finish(): void {
    if (this.recorder && this.recorder.state === "recording") {
      this.stopIntent = "finish";
      this.recorder.stop();
    }
  }

  cancel(): void {
    this.stopIntent = "cancel";
    this.stopMonitoring();
    if (this.recorder && this.recorder.state === "recording") {
      try {
        this.recorder.stop();
      } catch {
        // Ya detenida
      }
    }
    this.recorder = null;
    this.releaseStream();
    this.chunks = [];
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
    this.callbacks = null;
  }

  private launchRecorder(): void {
    if (!this.stream) return;
    this.chunks = [];
    this.vadState = createInitialVadState();
    this.startedAtMs = performance.now();
    this.lastTickMs = this.startedAtMs;

    const chosenMime = selectMimeType();
    const recorder = chosenMime
      ? new MediaRecorder(this.stream, { mimeType: chosenMime })
      : new MediaRecorder(this.stream);
    this.activeMimeType = recorder.mimeType || chosenMime || "audio/webm";
    this.recorder = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    recorder.onstop = () => void this.handleStop();

    recorder.start(250);
    this.startMonitoring();
  }

  private async handleStop(): Promise<void> {
    this.stopMonitoring();
    const intent = this.stopIntent;
    const rawChunks = this.chunks;
    const durationSeconds = Math.max(1, Math.round((performance.now() - this.startedAtMs) / 1000));
    const hadVoice = this.vadState.hasSpoken;
    this.chunks = [];
    this.releaseStream();
    this.recorder = null;

    this.callbacks?.onFrame({
      telemetry: IDLE_AURA_V2_TELEMETRY,
      elapsedSeconds: 0,
      hasSpoken: false,
      silenceCountdownMs: null,
    });

    if (intent !== "finish" || this.disposed) return;

    const rawBlob = new Blob(rawChunks, { type: this.activeMimeType });
    if (rawChunks.length === 0 || rawBlob.size < this.config.minAudioBytes || !hadVoice) {
      this.callbacks?.onError(
        "empty",
        hadVoice
          ? "La grabación quedó vacía. Intenta responder nuevamente."
          : "No se detectó voz suficiente durante la grabación. Intenta hablar más cerca del micrófono.",
      );
      return;
    }

    this.callbacks?.onProcessing();
    try {
      const normalized = await normalizeRecordedAudioForBackend(rawBlob, this.activeMimeType);
      if (this.disposed) return;
      this.callbacks?.onCaptured({
        blob: normalized.blob,
        filename: normalized.filename,
        durationSeconds,
        sizeBytes: normalized.blob.size,
      });
    } catch {
      if (!this.disposed) {
        this.callbacks?.onError("processing", "No fue posible procesar el audio grabado en este navegador.");
      }
    }
  }

  private startMonitoring(): void {
    if (!this.stream) return;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.audioCtx = ctx;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.72;
    ctx.createMediaStreamSource(this.stream).connect(analyser);

    const timeData = new Uint8Array(analyser.fftSize);
    const freqData = new Uint8Array(analyser.frequencyBinCount);

    const tick = (now: number) => {
      if (!this.recorder || this.recorder.state !== "recording") return;
      const dt = Math.min(120, Math.max(0, now - this.lastTickMs));
      this.lastTickMs = now;

      analyser.getByteTimeDomainData(timeData);
      let sqSum = 0;
      for (let i = 0; i < timeData.length; i += 1) {
        const norm = (timeData[i] - 128) / 128;
        sqSum += norm * norm;
      }
      const rms = Math.sqrt(sqSum / timeData.length);
      const elapsedMs = now - this.startedAtMs;
      const vad = evaluateVadTick(this.vadState, rms, dt, elapsedMs, this.autoStopOnSilence, this.config);
      this.vadState = vad.nextState;

      analyser.getByteFrequencyData(freqData);
      const bins = Array.from({ length: 32 }, (_, idx) => (idx < freqData.length ? freqData[idx] / 255 : 0));

      this.callbacks?.onFrame({
        telemetry: { audioLevel: Math.min(1, rms * 4.5), frequencyBins: bins, source: "microphone" },
        elapsedSeconds: Math.floor(elapsedMs / 1000),
        hasSpoken: vad.nextState.hasSpoken,
        silenceCountdownMs: vad.silenceCountdownMs,
      });

      if (vad.shouldAutoStopOnSilence || vad.maxDurationReached) {
        this.finish();
        return;
      }
      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  private stopMonitoring(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      if (ctx.state !== "closed") void ctx.close().catch(() => {});
    }
  }

  private releaseStream(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
  }
}
