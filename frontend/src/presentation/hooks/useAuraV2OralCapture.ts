import { useCallback, useEffect, useRef, useState } from "react";
import { IDLE_AURA_V2_TELEMETRY, type AuraV2AudioTelemetry } from "@/domain/models/auraV2";
import {
  AuraV2MicRecorderAdapter,
  type MicCaptureErrorCode,
  type V2CapturedAudio,
} from "@/infrastructure/audio/AuraV2MicRecorderAdapter";

export interface UseAuraV2OralCaptureDeps {
  readonly isAuraSpeaking: () => boolean;
  readonly onTelemetry: (frame: AuraV2AudioTelemetry) => void;
  readonly onStarted: () => void;
  readonly onProcessing: () => void;
  readonly onCaptured: () => void;
  readonly onCancelled: () => void;
  readonly onError: (reason: string) => void;
}

export interface OralCapturedClip extends V2CapturedAudio {
  readonly playbackUrl: string;
}

export function useAuraV2OralCapture(deps: UseAuraV2OralCaptureDeps) {
  const [hasConsent, setHasConsent] = useState(false);
  const [autoStopOnSilence, setAutoStopOnSilence] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [hasSpoken, setHasSpoken] = useState(false);
  const [silenceCountdownMs, setSilenceCountdownMs] = useState<number | null>(null);
  const [capturedClip, setCapturedClip] = useState<OralCapturedClip | null>(null);
  const [captureErrorCode, setCaptureErrorCode] = useState<MicCaptureErrorCode | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const adapterRef = useRef<AuraV2MicRecorderAdapter | null>(null);
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const playbackUrlRef = useRef<string | null>(null);
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const revokePlaybackUrl = useCallback(() => {
    if (playbackUrlRef.current) {
      URL.revokeObjectURL(playbackUrlRef.current);
      playbackUrlRef.current = null;
    }
  }, []);

  const getAdapter = useCallback(() => {
    if (!adapterRef.current) {
      adapterRef.current = new AuraV2MicRecorderAdapter();
    }
    return adapterRef.current;
  }, []);

  const startCapture = useCallback(async () => {
    if (depsRef.current.isAuraSpeaking()) return;

    setHasConsent(true);
    setCaptureErrorCode(null);
    setCaptureError(null);
    setElapsedSeconds(0);
    setHasSpoken(false);
    setSilenceCountdownMs(null);
    revokePlaybackUrl();
    setCapturedClip(null);

    const runId = ++runIdRef.current;
    const adapter = getAdapter();

    const started = await adapter.start(
      {
        onFrame: (frame) => {
          if (!mountedRef.current || runIdRef.current !== runId) return;
          depsRef.current.onTelemetry(frame.telemetry);
          setElapsedSeconds(frame.elapsedSeconds);
          setHasSpoken(frame.hasSpoken);
          setSilenceCountdownMs(frame.silenceCountdownMs);
        },
        onProcessing: () => {
          if (!mountedRef.current || runIdRef.current !== runId) return;
          depsRef.current.onProcessing();
        },
        onCaptured: (audio) => {
          if (!mountedRef.current || runIdRef.current !== runId) return;
          revokePlaybackUrl();
          const url = URL.createObjectURL(audio.blob);
          playbackUrlRef.current = url;
          setCapturedClip({ ...audio, playbackUrl: url });
          depsRef.current.onTelemetry(IDLE_AURA_V2_TELEMETRY);
          depsRef.current.onCaptured();
        },
        onError: (code, message) => {
          if (!mountedRef.current || runIdRef.current !== runId) return;
          setCaptureErrorCode(code);
          setCaptureError(message);
          depsRef.current.onTelemetry(IDLE_AURA_V2_TELEMETRY);
          depsRef.current.onError(message);
        },
      },
      autoStopOnSilence,
    );

    if (started && mountedRef.current && runIdRef.current === runId) {
      depsRef.current.onStarted();
    }
  }, [autoStopOnSilence, getAdapter, revokePlaybackUrl]);

  const finishCapture = useCallback(() => {
    adapterRef.current?.finish();
  }, []);

  const cancelCapture = useCallback(() => {
    runIdRef.current += 1;
    adapterRef.current?.cancel();
    depsRef.current.onTelemetry(IDLE_AURA_V2_TELEMETRY);
    setElapsedSeconds(0);
    setHasSpoken(false);
    setSilenceCountdownMs(null);
    depsRef.current.onCancelled();
  }, []);

  const discardCaptured = useCallback(() => {
    revokePlaybackUrl();
    setCapturedClip(null);
    setCaptureErrorCode(null);
    setCaptureError(null);
    depsRef.current.onCancelled();
  }, [revokePlaybackUrl]);

  const repeatCapture = useCallback(async () => {
    revokePlaybackUrl();
    setCapturedClip(null);
    await startCapture();
  }, [revokePlaybackUrl, startCapture]);

  const toggleAutoStopOnSilence = useCallback(() => {
    setAutoStopOnSilence((prev) => {
      const next = !prev;
      adapterRef.current?.setAutoStopOnSilence(next);
      return next;
    });
  }, []);

  const resetCapture = useCallback(() => {
    runIdRef.current += 1;
    adapterRef.current?.cancel();
    revokePlaybackUrl();
    setCapturedClip(null);
    setElapsedSeconds(0);
    setHasSpoken(false);
    setSilenceCountdownMs(null);
    setCaptureErrorCode(null);
    setCaptureError(null);
    depsRef.current.onTelemetry(IDLE_AURA_V2_TELEMETRY);
  }, [revokePlaybackUrl]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      adapterRef.current?.dispose();
      adapterRef.current = null;
      revokePlaybackUrl();
    };
  }, [revokePlaybackUrl]);

  return {
    hasConsent,
    autoStopOnSilence,
    elapsedSeconds,
    hasSpoken,
    silenceCountdownMs,
    capturedClip,
    captureErrorCode,
    captureError,
    startCapture,
    finishCapture,
    cancelCapture,
    discardCaptured,
    repeatCapture,
    toggleAutoStopOnSilence,
    resetCapture,
  };
}
