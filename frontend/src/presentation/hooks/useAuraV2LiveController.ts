import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  IDLE_AURA_V2_TELEMETRY,
  type AuraV2AudioTelemetry,
} from "@/domain/models/auraV2";
import {
  EMPTY_LIVE_METRICS,
  type AuraV2LiveControllerStatus,
  type AuraV2LiveMetrics,
  type AuraV2LiveNativeStage,
  type AuraV2LiveTranscriptEntry,
  type AuraV2LiveUserIntent,
} from "@/domain/models/auraV2Live";
import {
  mergeIncrementalTranscript,
  type LiveTranscriptMode,
} from "@/domain/rules/auraV2LiveTranscript";
import { AuraV2LiveWsClient } from "@/infrastructure/api/auraV2LiveClient";
import { AuraV2LiveAudioEngine } from "@/infrastructure/audio/auraV2LiveAudioEngine";

export interface LiveConnectOptions {
  readonly wsPath: string;
  readonly mode?: "lab" | "native";
  readonly stage?: AuraV2LiveNativeStage;
  readonly documentId?: string | null;
  readonly sessionId?: string | null;
  readonly projectTitle?: string;
  readonly contextSummary?: string;
  readonly triggerPrompt?: boolean;
}

export interface LiveStageUpdateOptions {
  readonly stage: AuraV2LiveNativeStage;
  readonly documentId?: string | null;
  readonly sessionId?: string | null;
  readonly triggerPrompt?: boolean;
}

export interface UseAuraV2LiveControllerOptions {
  readonly externalTelemetryRef?: MutableRefObject<AuraV2AudioTelemetry>;
  readonly maxReconnects?: number;
  readonly idlePauseMs?: number;
  readonly onReady?: () => void;
  readonly onSpeakingChange?: (speaking: boolean) => void;
  readonly onUserSpeakingChange?: (speaking: boolean) => void;
  readonly onTurnComplete?: () => void;
  readonly onInterrupted?: () => void;
  readonly onUserIntent?: (
    intent: AuraV2LiveUserIntent,
    stage: AuraV2LiveNativeStage,
    transcript: string,
  ) => void;
  readonly onFallbackToTraditional?: (reason: string) => void;
  readonly onExpired?: (message: string) => void;
}

/**
 * Controlador conversacional compartido para Gemini Live (/v2/live-lab y /#/v2 nativo).
 * Garantiza una sola conexión activa, exclusión de reconexiones infinitas, pausa por inactividad
 * y preservación de transcripciones ante interrupciones.
 */
export function useAuraV2LiveController(options: UseAuraV2LiveControllerOptions = {}) {
  const [status, setStatus] = useState<AuraV2LiveControllerStatus>("idle");
  const [connectedVoice, setConnectedVoice] = useState<string>("");
  const [isMuted, setIsMuted] = useState(false);
  const [isAuraSpeaking, setIsAuraSpeaking] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<AuraV2LiveMetrics>(EMPTY_LIVE_METRICS);
  const [transcripts, setTranscripts] = useState<AuraV2LiveTranscriptEntry[]>([]);

  const internalTelemetryRef = useRef<AuraV2AudioTelemetry>(IDLE_AURA_V2_TELEMETRY);
  const telemetryRef = options.externalTelemetryRef ?? internalTelemetryRef;

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const statusRef = useRef<AuraV2LiveControllerStatus>("idle");
  statusRef.current = status;

  const engineRef = useRef<AuraV2LiveAudioEngine | null>(null);
  const wsRef = useRef<AuraV2LiveWsClient | null>(null);
  const lastConnectOptsRef = useRef<LiveConnectOptions | null>(null);
  const pendingStageUpdateRef = useRef<LiveStageUpdateOptions | null>(null);
  const reconnectCountRef = useRef(0);
  const closingIntentionallyRef = useRef(false);
  const idleTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const turnEndTimestampRef = useRef<number | null>(null);
  const firstChunkReceivedAtRef = useRef<number | null>(null);
  const activeTurnIdRef = useRef<number | null>(null);
  const activeTranscriptIdsRef = useRef<{ user: string | null; aura: string | null }>({
    user: null,
    aura: null,
  });

  const maxReconnects = options.maxReconnects ?? 2;
  const idlePauseMs = options.idlePauseMs ?? 0;

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const setAuraSpeakingSafe = useCallback((speaking: boolean) => {
    setIsAuraSpeaking((prev) => {
      if (prev === speaking) return prev;
      optionsRef.current.onSpeakingChange?.(speaking);
      return speaking;
    });
  }, []);

  const setUserSpeakingSafe = useCallback((speaking: boolean) => {
    setIsUserSpeaking((prev) => {
      if (prev === speaking) return prev;
      optionsRef.current.onUserSpeakingChange?.(speaking);
      return speaking;
    });
  }, []);

  const cleanupResources = useCallback(
    (intentional = true) => {
      clearIdleTimer();
      closingIntentionallyRef.current = intentional;
      wsRef.current?.close();
      wsRef.current = null;
      engineRef.current?.dispose();
      engineRef.current = null;
      telemetryRef.current = IDLE_AURA_V2_TELEMETRY;
      firstChunkReceivedAtRef.current = null;
      activeTurnIdRef.current = null;
      setAuraSpeakingSafe(false);
      setUserSpeakingSafe(false);
    },
    [clearIdleTimer, setAuraSpeakingSafe, setUserSpeakingSafe, telemetryRef],
  );

  const upsertTranscript = useCallback(
    (
      speaker: "user" | "aura",
      text: string,
      isFinal: boolean,
      mode: LiveTranscriptMode = "delta",
    ) => {
      if (!text.trim()) return;
      const existingId = activeTranscriptIdsRef.current[speaker];
      const entryId =
        existingId ?? `${speaker}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      activeTranscriptIdsRef.current[speaker] = isFinal ? null : entryId;
      const timestamp = new Date().toLocaleTimeString("es-CO", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      setTranscripts((prev) => {
        const idx = prev.findIndex((item) => item.id === entryId);
        if (idx >= 0) {
          const current = prev[idx];
          const mergedText = mergeIncrementalTranscript(current.text, text, mode);
          const copy = [...prev];
          copy[idx] = {
            ...current,
            text: mergedText,
            isFinal,
            timestamp,
          };
          return copy;
        }
        return [
          ...prev.slice(-29),
          {
            id: entryId,
            speaker,
            text: text.trim(),
            isFinal,
            timestamp,
          },
        ];
      });
    },
    [],
  );

  const finalizeActiveTranscript = useCallback(
    (speaker: "user" | "aura", interrupted = false) => {
      const existingId = activeTranscriptIdsRef.current[speaker];
      if (!existingId) return;
      activeTranscriptIdsRef.current[speaker] = null;
      setTranscripts((prev) =>
        prev.map((item) =>
          item.id === existingId
            ? {
                ...item,
                isFinal: true,
                interrupted: interrupted ? true : item.interrupted,
              }
            : item,
        ),
      );
    },
    [],
  );

  const armIdleTimer = useCallback(
    (stage?: AuraV2LiveNativeStage) => {
      clearIdleTimer();
      if (idlePauseMs <= 0) return;
      const isWaitStage = stage === "UPLOAD" || stage === "ANALYZING";
      if (!isWaitStage) return;
      idleTimerRef.current = window.setTimeout(() => {
        if (!mountedRef.current) return;
        if (statusRef.current === "active") {
          cleanupResources(true);
          setStatus("paused");
          statusRef.current = "paused";
          setErrorMessage(
            "Pausé el micrófono durante la espera para cuidar la conexión. Puedes reanudar cuando quieras.",
          );
        }
      }, idlePauseMs);
    },
    [cleanupResources, clearIdleTimer, idlePauseMs],
  );

  const connectInternal = useCallback(
    async (opts: LiveConnectOptions, isReconnectAttempt: boolean): Promise<boolean> => {
      if (!isReconnectAttempt && (statusRef.current === "connecting" || statusRef.current === "active")) {
        return false;
      }
      if (!isReconnectAttempt) {
        reconnectCountRef.current = 0;
        pendingStageUpdateRef.current = null;
        setConnectedVoice("");
        setTranscripts([]);
        setMetrics(EMPTY_LIVE_METRICS);
      }

      cleanupResources(true);
      closingIntentionallyRef.current = false;
      lastConnectOptsRef.current = opts;
      setErrorMessage(null);
      setIsMuted(false);
      statusRef.current = "connecting";
      setStatus("connecting");
      turnEndTimestampRef.current = null;
      firstChunkReceivedAtRef.current = null;
      activeTurnIdRef.current = null;
      activeTranscriptIdsRef.current = { user: null, aura: null };

      const wsClient = new AuraV2LiveWsClient({
        onReady: (_model, voiceUsed, initialMetrics) => {
          if (!mountedRef.current) return;
          setConnectedVoice(voiceUsed || "Fola");
          setMetrics(initialMetrics);
          statusRef.current = "active";
          setStatus("active");
          armIdleTimer(pendingStageUpdateRef.current?.stage ?? opts.stage);
          const pending = pendingStageUpdateRef.current;
          pendingStageUpdateRef.current = null;
          if (pending) {
            wsClient.sendUpdateStage(pending);
          }
          optionsRef.current.onReady?.();
        },
        onAudioChunk: (b64, sampleRate, turnId) => {
          if (!mountedRef.current) return;
          if (turnId !== null && activeTurnIdRef.current !== turnId) {
            activeTurnIdRef.current = turnId;
            firstChunkReceivedAtRef.current = performance.now();
          } else if (firstChunkReceivedAtRef.current === null) {
            firstChunkReceivedAtRef.current = performance.now();
          }
          setAuraSpeakingSafe(true);
          engineRef.current?.enqueuePcm24k(b64, sampleRate);
        },
        onInputTranscript: (text, isFinal, mode) => {
          if (!mountedRef.current) return;
          upsertTranscript("user", text, isFinal, mode);
          if (lastConnectOptsRef.current?.stage) {
            armIdleTimer(lastConnectOptsRef.current.stage);
          }
        },
        onOutputTranscript: (text, isFinal, mode) => {
          if (!mountedRef.current) return;
          upsertTranscript("aura", text, isFinal, mode);
        },
        onInterrupted: (updatedMetrics) => {
          if (!mountedRef.current) return;
          engineRef.current?.interruptPlayback();
          setMetrics(updatedMetrics);
          finalizeActiveTranscript("aura", true);
          firstChunkReceivedAtRef.current = null;
          activeTurnIdRef.current = null;
          setAuraSpeakingSafe(false);
          optionsRef.current.onInterrupted?.();
        },
        onTurnComplete: (updatedMetrics) => {
          if (!mountedRef.current) return;
          engineRef.current?.markNewModelTurn();
          setMetrics(updatedMetrics);
          finalizeActiveTranscript("aura", false);
          firstChunkReceivedAtRef.current = null;
          activeTurnIdRef.current = null;
          setAuraSpeakingSafe(false);
          optionsRef.current.onTurnComplete?.();
        },
        onMetrics: (updatedMetrics) => {
          if (!mountedRef.current) return;
          setMetrics(updatedMetrics);
        },
        onStageUpdated: (stage, updatedMetrics) => {
          if (!mountedRef.current) return;
          setMetrics(updatedMetrics);
          armIdleTimer(stage);
        },
        onUserIntent: (intent, stage, transcript) => {
          if (!mountedRef.current) return;
          optionsRef.current.onUserIntent?.(intent, stage, transcript);
        },
        onContextRequiresReconnect: (stage, _reason) => {
          if (!mountedRef.current) return;
          const prevOpts = lastConnectOptsRef.current;
          if (!prevOpts || reconnectCountRef.current >= maxReconnects) {
            cleanupResources(true);
            const fallbackMsg =
              "No fue posible actualizar la conversación en vivo; puedes continuar con la voz tradicional.";
            setErrorMessage(fallbackMsg);
            statusRef.current = "error";
            setStatus("error");
            optionsRef.current.onFallbackToTraditional?.(fallbackMsg);
            return;
          }
          reconnectCountRef.current += 1;
          void connectInternal({ ...prevOpts, stage }, true);
        },
        onSessionExpired: (_reason, message) => {
          if (!mountedRef.current) return;
          cleanupResources(true);
          setErrorMessage(message);
          statusRef.current = "expired";
          setStatus("expired");
          optionsRef.current.onExpired?.(message);
        },
        onError: (_code, message) => {
          if (!mountedRef.current) return;
          cleanupResources(true);
          setErrorMessage(message);
          statusRef.current = "error";
          setStatus("error");
          optionsRef.current.onFallbackToTraditional?.(message);
        },
        onClose: () => {
          if (!mountedRef.current) return;
          const wasConnecting = statusRef.current === "connecting";
          engineRef.current?.dispose();
          engineRef.current = null;
          clearIdleTimer();
          pendingStageUpdateRef.current = null;
          setAuraSpeakingSafe(false);
          setUserSpeakingSafe(false);
          if (!closingIntentionallyRef.current) {
            if (wasConnecting) {
              const reason = "La conexión WebSocket de AURA Live se cerró antes de confirmarse.";
              statusRef.current = "error";
              setErrorMessage(reason);
              setStatus("error");
              optionsRef.current.onFallbackToTraditional?.(reason);
            } else {
              setStatus((prev) => (prev === "active" ? "paused" : prev));
            }
          }
        },
      });

      const audioEngine = new AuraV2LiveAudioEngine({
        onMicPcmChunk: (b64) => {
          wsClient.sendAudioChunk(b64);
        },
        onUserSpeechStart: () => {
          setUserSpeakingSafe(true);
        },
        onUserSpeechEnd: () => {
          setUserSpeakingSafe(false);
          turnEndTimestampRef.current = performance.now();
          wsClient.sendUserTurnEnd();
        },
        onClientBargeIn: () => {
          finalizeActiveTranscript("aura", true);
          setAuraSpeakingSafe(false);
          setUserSpeakingSafe(true);
          turnEndTimestampRef.current = performance.now();
          firstChunkReceivedAtRef.current = null;
          activeTurnIdRef.current = null;
          wsClient.sendInterrupt();
          optionsRef.current.onInterrupted?.();
        },
        onFirstAudioPlayed: () => {
          const now = performance.now();
          const receivedAt = firstChunkReceivedAtRef.current;
          const playDelayMs =
            receivedAt !== null ? Math.max(0, Math.round(now - receivedAt)) : null;
          const startedAt = turnEndTimestampRef.current;
          const fallbackLatencyMs =
            startedAt !== null ? Math.max(0, Math.round(now - startedAt)) : null;
          wsClient.sendPlaybackStarted(activeTurnIdRef.current, playDelayMs, fallbackLatencyMs);
        },
        onTelemetry: (telemetry) => {
          telemetryRef.current = telemetry;
        },
        onError: (message) => {
          cleanupResources(true);
          setErrorMessage(message);
          statusRef.current = "error";
          setStatus("error");
          optionsRef.current.onFallbackToTraditional?.(message);
        },
      });

      wsRef.current = wsClient;
      engineRef.current = audioEngine;

      try {
        await audioEngine.start();
        wsClient.connect(opts.wsPath, {
          mode: opts.mode,
          stage: opts.stage,
          documentId: opts.documentId,
          sessionId: opts.sessionId,
          projectTitle: opts.projectTitle,
          contextSummary: opts.contextSummary,
          triggerPrompt: opts.triggerPrompt,
        });
        return true;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "No fue posible acceder al micrófono para iniciar AURA Live.";
        cleanupResources(true);
        setErrorMessage(message);
        statusRef.current = "error";
        setStatus("error");
        optionsRef.current.onFallbackToTraditional?.(message);
        return false;
      }
    },
    [
      armIdleTimer,
      cleanupResources,
      clearIdleTimer,
      finalizeActiveTranscript,
      maxReconnects,
      setAuraSpeakingSafe,
      setUserSpeakingSafe,
      telemetryRef,
      upsertTranscript,
    ],
  );

  const connect = useCallback(
    (opts: LiveConnectOptions) => connectInternal(opts, false),
    [connectInternal],
  );

  const updateStage = useCallback(
    (opts: LiveStageUpdateOptions): boolean => {
      if (lastConnectOptsRef.current) {
        lastConnectOptsRef.current = {
          ...lastConnectOptsRef.current,
          stage: opts.stage,
          documentId: opts.documentId ?? lastConnectOptsRef.current.documentId,
          sessionId: opts.sessionId ?? lastConnectOptsRef.current.sessionId,
          triggerPrompt: opts.triggerPrompt,
        };
      }
      armIdleTimer(opts.stage);
      if (statusRef.current === "connecting") {
        pendingStageUpdateRef.current = opts;
        return true;
      }
      if (statusRef.current !== "active") {
        return false;
      }
      return wsRef.current?.sendUpdateStage(opts) ?? false;
    },
    [armIdleTimer],
  );

  const pause = useCallback(() => {
    cleanupResources(true);
    statusRef.current = "paused";
    setStatus("paused");
  }, [cleanupResources]);

  const disconnect = useCallback(() => {
    cleanupResources(true);
    statusRef.current = "idle";
    setStatus("idle");
  }, [cleanupResources]);

  const reconnect = useCallback(async (): Promise<boolean> => {
    const prev = lastConnectOptsRef.current;
    if (!prev) return false;
    reconnectCountRef.current = 0;
    return connectInternal(prev, false);
  }, [connectInternal]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      engineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const interrupt = useCallback(() => {
    engineRef.current?.interruptPlayback();
    finalizeActiveTranscript("aura", true);
    setAuraSpeakingSafe(false);
    turnEndTimestampRef.current = performance.now();
    firstChunkReceivedAtRef.current = null;
    activeTurnIdRef.current = null;
    wsRef.current?.sendInterrupt();
    optionsRef.current.onInterrupted?.();
  }, [finalizeActiveTranscript, setAuraSpeakingSafe]);

  const sendTextTurn = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean || statusRef.current !== "active") return;
      upsertTranscript("user", clean, true, "final");
      turnEndTimestampRef.current = performance.now();
      firstChunkReceivedAtRef.current = null;
      activeTurnIdRef.current = null;
      wsRef.current?.sendTextTurn(clean);
    },
    [upsertTranscript],
  );

  const cleanupRef = useRef(cleanupResources);
  cleanupRef.current = cleanupResources;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupRef.current(true);
    };
  }, []);

  return {
    status,
    connectedVoice,
    isActive: status === "active",
    isConnecting: status === "connecting",
    isEngaged: status === "connecting" || status === "active",
    // La conexión solo controla audio activamente tras recibir confirmación `ready` del WebSocket.
    isControllingAudio: status === "active",
    isMuted,
    isAuraSpeaking,
    isUserSpeaking,
    errorMessage,
    metrics,
    transcripts,
    telemetryRef,
    connect,
    updateStage,
    pause,
    disconnect,
    reconnect,
    toggleMute,
    interrupt,
    sendTextTurn,
    clearError: () => setErrorMessage(null),
  };
}
