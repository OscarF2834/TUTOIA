import type {
  AuraV2AudioTelemetry,
  AuraV2BrowserVoiceProbe,
  AuraV2ScriptId,
  AuraV2SpeechPayload,
} from "@/domain/models/auraV2";
import type { IAuraV2ApiPort } from "@/domain/ports/auraV2ApiPort";
import { getAuraV2FallbackText } from "@/domain/rules/auraV2Scripts";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import {
  AuraV2PlaybackEngine,
  type PlaybackEngineCallbacks,
} from "@/infrastructure/audio/auraV2PlaybackEngine";
import { probeBrowserSpanishVoices } from "@/infrastructure/audio/browserVoiceProbe";

export type AuraV2PlayOutcome = "tts" | "browser" | "blocked" | "cancelled" | "failed";
export type AuraV2PlayCallbacks = PlaybackEngineCallbacks;

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export class AuraV2VoiceController {
  private readonly api: IAuraV2ApiPort;
  private readonly engine = new AuraV2PlaybackEngine();
  private audioCtx: AudioContext | null = null;
  private activeAbort: AbortController | null = null;
  private preloadAbort: AbortController | null = null;
  private preloadPromise: Promise<AuraV2SpeechPayload | null> | null = null;
  private preloadedWelcome: AuraV2SpeechPayload | null = null;
  private activeRunId = 0;
  private disposed = false;
  private muted = false;

  constructor(api: IAuraV2ApiPort) {
    this.api = api;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.engine.setGainMuted(this.audioCtx, muted);
  }

  probeBrowserVoices(): AuraV2BrowserVoiceProbe {
    return probeBrowserSpanishVoices();
  }

  preloadWelcomeOnce(): void {
    if (this.disposed || this.preloadedWelcome || this.preloadPromise) return;
    const controller = new AbortController();
    this.preloadAbort = controller;
    const pending = this.api
      .synthesizeV2Speech("WELCOME_INTRO", {}, controller.signal)
      .then((payload) => {
        if (!this.disposed && !controller.signal.aborted && !this.preloadedWelcome) {
          this.preloadedWelcome = payload;
          return payload;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        if (this.preloadAbort === controller) this.preloadAbort = null;
        if (this.preloadPromise === pending) this.preloadPromise = null;
      });
    this.preloadPromise = pending;
  }

  async playScript(
    scriptId: AuraV2ScriptId,
    callbacks: AuraV2PlayCallbacks,
    params: Readonly<Record<string, string>> = {},
    allowPreloaded = true,
  ): Promise<AuraV2PlayOutcome> {
    if (this.disposed) return "cancelled";
    this.stop(callbacks.onTelemetry);
    const runId = ++this.activeRunId;
    const isStale = () => this.disposed || runId !== this.activeRunId;

    const unlocked = await this.ensureAudioContextRunning();
    if (isStale()) return "cancelled";
    if (!unlocked) return "blocked";

    try {
      const payload = await this.obtainPayload(scriptId, params, allowPreloaded, isStale);
      if (!payload || isStale()) return "cancelled";
      if (!this.audioCtx || this.audioCtx.state !== "running") return "blocked";
      await this.engine.playDecodedBlob(this.audioCtx, payload, this.muted, isStale, callbacks);
      return isStale() ? "cancelled" : "tts";
    } catch (error) {
      if (isStale()) return "cancelled";
      if (error instanceof DOMException && error.name === "AbortError") {
        return "cancelled";
      }
      const fallbackText = getAuraV2FallbackText(scriptId, params);
      const reasonText =
        error instanceof Error ? error.message : "Proveedor de voz neuronal no disponible";
      console.warn(
        `[AURA V2 TTS] Respaldo Web Speech activado para ${scriptId}: ${reasonText}`,
      );
      const spokeLocally = await this.engine.playBrowserSpeech(
        fallbackText,
        this.muted,
        isStale,
        callbacks,
      );
      if (isStale()) return "cancelled";
      return spokeLocally ? "browser" : "failed";
    }
  }

  async playSessionSpeech(
    sessionId: string,
    fallbackText: string,
    callbacks: AuraV2PlayCallbacks,
  ): Promise<AuraV2PlayOutcome> {
    return this.playAuthorizedSessionAudio(
      (signal) => this.api.synthesizeV2SessionSpeech(sessionId, signal),
      `sesión ${sessionId}`,
      fallbackText,
      callbacks,
    );
  }

  async playClosingSpeech(
    sessionId: string,
    fallbackText: string,
    callbacks: AuraV2PlayCallbacks,
  ): Promise<AuraV2PlayOutcome> {
    return this.playAuthorizedSessionAudio(
      (signal) => this.api.synthesizeV2ClosingSpeech(sessionId, signal),
      `cierre ${sessionId}`,
      fallbackText,
      callbacks,
    );
  }

  private async playAuthorizedSessionAudio(
    fetchPayload: (signal: AbortSignal) => Promise<AuraV2SpeechPayload>,
    label: string,
    fallbackText: string,
    callbacks: AuraV2PlayCallbacks,
  ): Promise<AuraV2PlayOutcome> {
    if (this.disposed) return "cancelled";
    this.stop(callbacks.onTelemetry);
    const runId = ++this.activeRunId;
    const isStale = () => this.disposed || runId !== this.activeRunId;

    const unlocked = await this.ensureAudioContextRunning();
    if (isStale()) return "cancelled";
    if (!unlocked) return "blocked";

    const controller = new AbortController();
    this.activeAbort = controller;
    try {
      const payload = await fetchPayload(controller.signal);
      if (this.activeAbort === controller) this.activeAbort = null;
      if (!payload || isStale()) return "cancelled";
      if (!this.audioCtx || this.audioCtx.state !== "running") return "blocked";
      await this.engine.playDecodedBlob(this.audioCtx, payload, this.muted, isStale, callbacks);
      return isStale() ? "cancelled" : "tts";
    } catch (error) {
      if (this.activeAbort === controller) this.activeAbort = null;
      if (isStale()) return "cancelled";
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Nunca degradar a Web Speech ante errores semánticos o de cuota/validación (404/409/422/429).
      const httpStatus =
        error instanceof ApiHttpError
          ? error.status
          : typeof error === "object" && error !== null && "status" in error
            ? (error as { status?: unknown }).status
            : null;
      if (httpStatus === 404 || httpStatus === 409 || httpStatus === 422 || httpStatus === 429) {
        throw error;
      }
      const reasonText = error instanceof Error ? error.message : "Proveedor de voz no disponible";
      console.warn(`[AURA V2 TTS] Respaldo Web Speech activado para ${label}: ${reasonText}`);
      const spokeLocally = await this.engine.playBrowserSpeech(
        fallbackText,
        this.muted,
        isStale,
        callbacks,
      );
      if (isStale()) return "cancelled";
      return spokeLocally ? "browser" : "failed";
    }
  }

  stop(onTelemetry?: (t: AuraV2AudioTelemetry) => void): void {
    this.activeRunId += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.engine.stop(onTelemetry);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    if (this.preloadAbort) {
      this.preloadAbort.abort();
      this.preloadAbort = null;
    }
    this.preloadedWelcome = null;
    this.preloadPromise = null;
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      if (ctx.state !== "closed") {
        void ctx.close().catch(() => {});
      }
    }
  }

  private async ensureAudioContextRunning(): Promise<boolean> {
    const Ctor = getAudioContextCtor();
    if (!Ctor) return false;
    if (!this.audioCtx || this.audioCtx.state === "closed") {
      this.audioCtx = new Ctor();
    }
    if (this.audioCtx.state === "suspended") {
      try {
        await this.audioCtx.resume();
      } catch {
        return false;
      }
    }
    return this.audioCtx.state === "running";
  }

  private async obtainPayload(
    scriptId: AuraV2ScriptId,
    params: Readonly<Record<string, string>>,
    allowPreloaded: boolean,
    isStale: () => boolean,
  ): Promise<AuraV2SpeechPayload | null> {
    if (allowPreloaded && scriptId === "WELCOME_INTRO") {
      if (this.preloadedWelcome) {
        const cached = this.preloadedWelcome;
        this.preloadedWelcome = null;
        return cached;
      }
      if (this.preloadPromise) {
        const awaited = await this.preloadPromise;
        this.preloadedWelcome = null;
        if (isStale()) return null;
        if (awaited) return awaited;
      }
    }
    const controller = new AbortController();
    this.activeAbort = controller;
    try {
      const payload = await this.api.synthesizeV2Speech(scriptId, params, controller.signal);
      return isStale() ? null : payload;
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }
}
