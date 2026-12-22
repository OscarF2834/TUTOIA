import { IDLE_AURA_V2_TELEMETRY, type AuraV2AudioTelemetry } from "@/domain/models/auraV2";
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
  readonly shouldContinue?: () => boolean;
}

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg", "audio/mp4"];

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

function stopStreamTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => {
    track.onended = null;
    try {
      track.stop();
    } catch {
      // Track ya detenido
    }
  });
}

export class AuraV2MicRecorderAdapter {
  private readonly config: AuraV2VadConfig;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private audioCtx: AudioContext | null = null;
  private rafId: number | null = null;
  private maxDurationTimerId: number | null = null;
  private chunks: Blob[] = [];
  private callbacks: V2MicCallbacks | null = null;
  private stopIntent: "finish" | "cancel" | "unexpected" = "unexpected";
  private autoStopOnSilence = true;
  private vadState: AuraV2VadState = createInitialVadState();
  private startedAtMs = 0;
  private lastTickMs = 0;
  private activeMimeType = "audio/webm";
  private startAttemptId = 0;
  private recordingToken = 0;
  private isRequesting = false;
  private disposed = false;

  constructor(config: AuraV2VadConfig = DEFAULT_AURA_V2_VAD_CONFIG) {
    this.config = config;
  }

  get isActive(): boolean {
    return this.isRequesting || this.recorder?.state === "recording";
  }

  setAutoStopOnSilence(enabled: boolean): void {
    this.autoStopOnSilence = enabled;
  }

  async start(callbacks: V2MicCallbacks, autoStopOnSilence = true): Promise<boolean> {
    if (this.disposed || this.isActive) return false;
    const attemptId = ++this.startAttemptId;
    this.isRequesting = true;
    this.callbacks = callbacks;
    this.autoStopOnSilence = autoStopOnSilence;

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      this.isRequesting = false;
      callbacks.onError("unsupported", "Tu navegador no soporta grabación local de audio.");
      return false;
    }

    let acquiredStream: MediaStream;
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      this.isRequesting = false;
      if (!this.disposed && attemptId === this.startAttemptId) {
        const classified = classifyMicError(err);
        callbacks.onError(classified.code, classified.message);
      }
      return false;
    }

    this.isRequesting = false;
    const blockedByCaller = callbacks.shouldContinue ? !callbacks.shouldContinue() : false;
    if (this.disposed || attemptId !== this.startAttemptId || blockedByCaller) {
      stopStreamTracks(acquiredStream);
      return false;
    }

    this.stream = acquiredStream;
    return this.launchRecorder(callbacks);
  }

  finish(): void {
    if (this.recorder && this.recorder.state === "recording") {
      this.stopIntent = "finish";
      try {
        this.recorder.stop();
      } catch {
        this.abortWithError("unavailable", "No fue posible finalizar la grabación del micrófono.");
      }
    }
  }

  cancel(): void {
    this.startAttemptId += 1;
    this.recordingToken += 1;
    this.isRequesting = false;
    this.stopIntent = "cancel";
    this.stopMonitoring();
    const rec = this.recorder;
    this.recorder = null;
    if (rec) {
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.onerror = null;
      if (rec.state === "recording") {
        try {
          rec.stop();
        } catch {
          // Ya detenida
        }
      }
    }
    stopStreamTracks(this.stream);
    this.stream = null;
    this.chunks = [];
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
    this.callbacks = null;
  }

  private launchRecorder(callbacks: V2MicCallbacks): boolean {
    if (!this.stream) return false;
    const recToken = ++this.recordingToken;
    this.stopIntent = "unexpected";
    this.chunks = [];
    this.vadState = createInitialVadState();
    this.startedAtMs = performance.now();
    this.lastTickMs = this.startedAtMs;

    this.stream.getTracks().forEach((track) => {
      track.onended = () => {
        if (!this.disposed && recToken === this.recordingToken && this.stopIntent === "unexpected") {
          this.abortWithError("unavailable", "Se desconectó el micrófono durante la grabación.");
        }
      };
    });

    try {
      const chosenMime = MIME_CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c)) ?? "";
      const recorder = chosenMime ? new MediaRecorder(this.stream, { mimeType: chosenMime }) : new MediaRecorder(this.stream);
      this.activeMimeType = recorder.mimeType || chosenMime || "audio/webm";
      this.recorder = recorder;

      recorder.ondataavailable = (event) => {
        if (!this.disposed && recToken === this.recordingToken && event.data.size > 0) this.chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (!this.disposed && recToken === this.recordingToken) {
          this.abortWithError("unavailable", "Ocurrió un error al capturar el audio del micrófono.");
        }
      };
      recorder.onstop = () => {
        if (!this.disposed && recToken === this.recordingToken) void this.handleStop(recToken, callbacks);
      };

      if (!this.startMonitoring(recToken, callbacks)) {
        this.abortWithError("unavailable", "No fue posible inicializar el análisis de audio del micrófono.");
        return false;
      }
      recorder.start(250);
      return true;
    } catch {
      this.abortWithError("unavailable", "No fue posible iniciar la grabación en este navegador.");
      return false;
    }
  }

  private abortWithError(code: MicCaptureErrorCode, message: string): void {
    const cb = this.callbacks;
    this.cancel();
    cb?.onFrame({ telemetry: IDLE_AURA_V2_TELEMETRY, elapsedSeconds: 0, hasSpoken: false, silenceCountdownMs: null });
    cb?.onError(code, message);
  }

  private async handleStop(recToken: number, callbacks: V2MicCallbacks): Promise<void> {
    this.stopMonitoring();
    const intent = this.stopIntent;
    const rawChunks = this.chunks;
    const durationSeconds = Math.max(1, Math.round((performance.now() - this.startedAtMs) / 1000));
    const hadVoice = this.vadState.hasSpoken;
    this.chunks = [];
    stopStreamTracks(this.stream);
    this.stream = null;
    this.recorder = null;

    callbacks.onFrame({ telemetry: IDLE_AURA_V2_TELEMETRY, elapsedSeconds: 0, hasSpoken: false, silenceCountdownMs: null });
    if (this.disposed || recToken !== this.recordingToken || intent === "cancel") return;
    if (intent !== "finish") {
      callbacks.onError("unavailable", "La grabación se detuvo inesperadamente. Intenta responder nuevamente.");
      return;
    }

    const rawBlob = new Blob(rawChunks, { type: this.activeMimeType });
    if (rawChunks.length === 0 || rawBlob.size < this.config.minAudioBytes || !hadVoice) {
      callbacks.onError(
        "empty",
        hadVoice
          ? "La grabación quedó vacía. Intenta responder nuevamente."
          : "No se detectó voz suficiente durante la grabación. Intenta hablar más cerca del micrófono.",
      );
      return;
    }

    callbacks.onProcessing();
    try {
      const normalized = await normalizeRecordedAudioForBackend(rawBlob, this.activeMimeType);
      if (this.disposed || recToken !== this.recordingToken) return;
      callbacks.onCaptured({ blob: normalized.blob, filename: normalized.filename, durationSeconds, sizeBytes: normalized.blob.size });
    } catch {
      if (!this.disposed && recToken === this.recordingToken) {
        callbacks.onError("processing", "No fue posible procesar el audio grabado en este navegador.");
      }
    }
  }

  private startMonitoring(recToken: number, callbacks: V2MicCallbacks): boolean {
    if (!this.stream || typeof window === "undefined") return false;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return false;
    try {
      const ctx = new Ctor();
      this.audioCtx = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      ctx.createMediaStreamSource(this.stream).connect(analyser);

      const timeData = new Uint8Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);

      this.maxDurationTimerId = globalThis.setTimeout(() => {
        if (!this.disposed && recToken === this.recordingToken && this.recorder?.state === "recording") {
          this.finish();
        }
      }, this.config.maxDurationSeconds * 1000) as unknown as number;

      const tick = (now: number) => {
        if (this.disposed || recToken !== this.recordingToken || !this.recorder || this.recorder.state !== "recording") return;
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
        callbacks.onFrame({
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
      return true;
    } catch {
      this.stopMonitoring();
      return false;
    }
  }

  private stopMonitoring(): void {
    if (this.maxDurationTimerId !== null) {
      globalThis.clearTimeout(this.maxDurationTimerId);
      this.maxDurationTimerId = null;
    }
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
}
