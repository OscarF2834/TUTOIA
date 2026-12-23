import { useCallback, useEffect, useRef, useState } from "react";
import {
  IDLE_AURA_V2_TELEMETRY,
  type AuraV2AudioTelemetry,
  type AuraV2VisualState,
} from "@/domain/models/auraV2";
import {
  EMPTY_LIVE_METRICS,
  type AuraV2LiveAcademicContextPreview,
  type AuraV2LiveBackendStatus,
  type AuraV2LiveLabStatus,
  type AuraV2LiveMetrics,
  type AuraV2LiveTranscriptEntry,
} from "@/domain/models/auraV2Live";
import {
  AuraV2LiveWsClient,
  fetchAuraV2LiveAcademicContext,
  fetchAuraV2LiveStatus,
} from "@/infrastructure/api/auraV2LiveClient";
import { AuraV2LiveAudioEngine } from "@/infrastructure/audio/auraV2LiveAudioEngine";

const DEFAULT_FICTIONAL_TITLE =
  "Sistema inteligente de monitoreo energético para laboratorios UTS (Práctica ficticia)";
const DEFAULT_FICTIONAL_SUMMARY =
  "Prototipo ficticio con nodos ESP32, protocolo MQTT, almacenamiento en InfluxDB y tablero web de alertas tempranas.";

export function useAuraV2LiveLab(initialSessionId?: string | null) {
  const [backendStatus, setBackendStatus] = useState<AuraV2LiveBackendStatus | null>(null);
  const [academicContext, setAcademicContext] =
    useState<AuraV2LiveAcademicContextPreview | null>(null);
  const [labStatus, setLabStatus] = useState<AuraV2LiveLabStatus>("loading");
  const [visualState, setVisualState] = useState<AuraV2VisualState>("bienvenida");
  const [isMuted, setIsMuted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [projectTitle, setProjectTitle] = useState(DEFAULT_FICTIONAL_TITLE);
  const [contextSummary, setContextSummary] = useState(DEFAULT_FICTIONAL_SUMMARY);
  const [metrics, setMetrics] = useState<AuraV2LiveMetrics>(EMPTY_LIVE_METRICS);
  const [transcripts, setTranscripts] = useState<AuraV2LiveTranscriptEntry[]>([]);

  const telemetryRef = useRef<AuraV2AudioTelemetry>(IDLE_AURA_V2_TELEMETRY);
  const engineRef = useRef<AuraV2LiveAudioEngine | null>(null);
  const wsRef = useRef<AuraV2LiveWsClient | null>(null);
  const turnEndTimestampRef = useRef<number | null>(null);
  const activeTranscriptIdsRef = useRef<{ user: string | null; aura: string | null }>({
    user: null,
    aura: null,
  });

  const cleanupResources = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    engineRef.current?.dispose();
    engineRef.current = null;
    telemetryRef.current = IDLE_AURA_V2_TELEMETRY;
  }, []);

  const refreshStatus = useCallback(async () => {
    setLabStatus("loading");
    setErrorMessage(null);
    setAcademicContext(null);
    try {
      const status = await fetchAuraV2LiveStatus();
      setBackendStatus(status);
      if (!status.enabled) {
        setLabStatus("disabled");
        return;
      }
      if (initialSessionId?.trim()) {
        const preview = await fetchAuraV2LiveAcademicContext(initialSessionId.trim());
        setAcademicContext(preview);
      }
      setLabStatus("ready");
    } catch (err) {
      setLabStatus("error");
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "No se pudo consultar el estado del laboratorio AURA Live.",
      );
    }
  }, [initialSessionId]);

  useEffect(() => {
    void refreshStatus();
    return () => {
      cleanupResources();
    };
  }, [cleanupResources, refreshStatus]);

  const upsertTranscript = useCallback(
    (speaker: "user" | "aura", text: string, isFinal: boolean) => {
      const clean = text.trim();
      if (!clean) return;
      const key = speaker;
      const existingId = activeTranscriptIdsRef.current[key];
      const entryId = existingId ?? `${speaker}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      if (!isFinal) {
        activeTranscriptIdsRef.current[key] = entryId;
      } else {
        activeTranscriptIdsRef.current[key] = null;
      }
      const timestamp = new Date().toLocaleTimeString("es-CO", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      setTranscripts((prev) => {
        const idx = prev.findIndex((item) => item.id === entryId);
        const nextEntry: AuraV2LiveTranscriptEntry = {
          id: entryId,
          speaker,
          text: clean,
          isFinal,
          timestamp,
        };
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = nextEntry;
          return copy;
        }
        return [...prev.slice(-24), nextEntry];
      });
    },
    [],
  );

  const startSession = useCallback(async () => {
    if (!backendStatus?.enabled) {
      setLabStatus("disabled");
      return;
    }
    if (initialSessionId?.trim() && !academicContext) {
      setLabStatus("error");
      return;
    }
    cleanupResources();
    setErrorMessage(null);
    setTranscripts([]);
    setMetrics(EMPTY_LIVE_METRICS);
    setIsMuted(false);
    setLabStatus("connecting");
    setVisualState("analizando");
    turnEndTimestampRef.current = null;
    activeTranscriptIdsRef.current = { user: null, aura: null };

    const wsClient = new AuraV2LiveWsClient({
      onReady: (_model, _voice, initialMetrics) => {
        setMetrics(initialMetrics);
        setLabStatus("active");
        setVisualState("escuchando");
      },
      onAudioChunk: (b64, sampleRate) => {
        setVisualState("hablando");
        engineRef.current?.enqueuePcm24k(b64, sampleRate);
      },
      onInputTranscript: (text, isFinal) => {
        upsertTranscript("user", text, isFinal);
        if (isFinal) {
          turnEndTimestampRef.current = performance.now();
        }
      },
      onOutputTranscript: (text, isFinal) => {
        upsertTranscript("aura", text, isFinal);
      },
      onInterrupted: (updatedMetrics) => {
        engineRef.current?.interruptPlayback();
        setMetrics(updatedMetrics);
        activeTranscriptIdsRef.current.aura = null;
        setVisualState("escuchando");
      },
      onTurnComplete: (updatedMetrics) => {
        engineRef.current?.markNewModelTurn();
        setMetrics(updatedMetrics);
        activeTranscriptIdsRef.current.aura = null;
        setVisualState((prev) => (prev === "hablando" ? "escuchando" : prev));
      },
      onMetrics: (updatedMetrics) => {
        setMetrics(updatedMetrics);
      },
      onError: (_code, message) => {
        setErrorMessage(message);
        setLabStatus("error");
        setVisualState("bienvenida");
        cleanupResources();
      },
      onClose: () => {
        setLabStatus((prev) => (prev === "active" || prev === "connecting" ? "ended" : prev));
        setVisualState("bienvenida");
        engineRef.current?.dispose();
        engineRef.current = null;
      },
    });

    const audioEngine = new AuraV2LiveAudioEngine({
      onMicPcmChunk: (b64) => {
        wsClient.sendAudioChunk(b64);
      },
      onUserSpeechStart: () => {
        setVisualState("escuchando");
      },
      onUserSpeechEnd: () => {
        turnEndTimestampRef.current = performance.now();
        wsClient.sendUserTurnEnd();
        setVisualState("analizando");
      },
      onClientBargeIn: () => {
        turnEndTimestampRef.current = performance.now();
        wsClient.sendInterrupt();
        setVisualState("escuchando");
      },
      onFirstAudioPlayed: () => {
        const startedAt = turnEndTimestampRef.current;
        const playedMs = startedAt !== null ? Math.max(0, Math.round(performance.now() - startedAt)) : null;
        wsClient.sendPlaybackStarted(playedMs);
      },
      onTelemetry: (telemetry) => {
        telemetryRef.current = telemetry;
      },
      onError: (message) => {
        setErrorMessage(message);
        setLabStatus("error");
        setVisualState("bienvenida");
        cleanupResources();
      },
    });

    wsRef.current = wsClient;
    engineRef.current = audioEngine;

    try {
      await audioEngine.start();
      wsClient.connect(backendStatus.wsPath, {
        sessionId: academicContext?.sessionId ?? initialSessionId ?? undefined,
        projectTitle: academicContext ? undefined : projectTitle,
        contextSummary: academicContext ? undefined : contextSummary,
      });
    } catch (err) {
      cleanupResources();
      setLabStatus("error");
      setVisualState("bienvenida");
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "No fue posible acceder al micrófono para iniciar AURA Live.",
      );
    }
  }, [
    academicContext,
    backendStatus,
    cleanupResources,
    contextSummary,
    initialSessionId,
    projectTitle,
    upsertTranscript,
  ]);

  const stopSession = useCallback(() => {
    cleanupResources();
    setLabStatus(backendStatus?.enabled ? "ended" : "disabled");
    setVisualState("bienvenida");
  }, [backendStatus?.enabled, cleanupResources]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      engineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const manualInterrupt = useCallback(() => {
    engineRef.current?.interruptPlayback();
    turnEndTimestampRef.current = performance.now();
    wsRef.current?.sendInterrupt();
    setVisualState("escuchando");
  }, []);

  const sendTextTurn = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean || labStatus !== "active") return;
      upsertTranscript("user", clean, true);
      turnEndTimestampRef.current = performance.now();
      setVisualState("analizando");
      wsRef.current?.sendTextTurn(clean);
    },
    [labStatus, upsertTranscript],
  );

  return {
    backendStatus,
    academicContext,
    labStatus,
    visualState,
    isMuted,
    errorMessage,
    projectTitle,
    contextSummary,
    metrics,
    transcripts,
    telemetryRef,
    setProjectTitle,
    setContextSummary,
    refreshStatus,
    startSession,
    stopSession,
    toggleMute,
    manualInterrupt,
    sendTextTurn,
  };
}
