import { useCallback, useEffect, useState } from "react";
import type { AuraV2VisualState } from "@/domain/models/auraV2";
import type {
  AuraV2LiveAcademicContextPreview,
  AuraV2LiveBackendStatus,
  AuraV2LiveLabStatus,
} from "@/domain/models/auraV2Live";
import {
  fetchAuraV2LiveAcademicContext,
  fetchAuraV2LiveStatus,
} from "@/infrastructure/api/auraV2LiveClient";
import { useAuraV2LiveController } from "@/presentation/hooks/useAuraV2LiveController";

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
  const [statusError, setStatusError] = useState<string | null>(null);
  const [projectTitle, setProjectTitle] = useState(DEFAULT_FICTIONAL_TITLE);
  const [contextSummary, setContextSummary] = useState(DEFAULT_FICTIONAL_SUMMARY);

  const controller = useAuraV2LiveController({
    maxReconnects: 1,
    onReady: () => {
      setLabStatus("active");
      setVisualState("escuchando");
    },
    onSpeakingChange: (speaking) => {
      setVisualState(speaking ? "hablando" : "escuchando");
    },
    onUserSpeakingChange: (speaking) => {
      if (speaking) setVisualState("escuchando");
    },
    onInterrupted: () => {
      setVisualState("escuchando");
    },
    onTurnComplete: () => {
      setVisualState((prev) => (prev === "hablando" ? "escuchando" : prev));
    },
    onExpired: () => {
      setLabStatus("expired");
      setVisualState("bienvenida");
    },
    onFallbackToTraditional: () => {
      setLabStatus("error");
      setVisualState("bienvenida");
    },
  });

  const { disconnect, connect, pause } = controller;

  const refreshStatus = useCallback(async () => {
    setLabStatus("loading");
    setStatusError(null);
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
      setStatusError(
        err instanceof Error
          ? err.message
          : "No se pudo consultar el estado del laboratorio AURA Live.",
      );
    }
  }, [initialSessionId]);

  useEffect(() => {
    void refreshStatus();
    return () => {
      disconnect();
    };
  }, [disconnect, refreshStatus]);

  useEffect(() => {
    if (controller.status === "paused" && labStatus === "active") {
      setLabStatus("ended");
      setVisualState("bienvenida");
    }
  }, [controller.status, labStatus]);

  const startSession = useCallback(async () => {
    if (!backendStatus?.enabled) {
      setLabStatus("disabled");
      return;
    }
    if (initialSessionId?.trim() && !academicContext) {
      setLabStatus("error");
      return;
    }
    setStatusError(null);
    setLabStatus("connecting");
    setVisualState("analizando");
    await connect({
      wsPath: backendStatus.wsPath,
      mode: "lab",
      sessionId: academicContext?.sessionId ?? initialSessionId ?? undefined,
      projectTitle: academicContext ? undefined : projectTitle,
      contextSummary: academicContext ? undefined : contextSummary,
    });
  }, [academicContext, backendStatus, connect, contextSummary, initialSessionId, projectTitle]);

  const stopSession = useCallback(() => {
    pause();
    setLabStatus(backendStatus?.enabled ? "ended" : "disabled");
    setVisualState("bienvenida");
  }, [backendStatus?.enabled, pause]);

  const sendTextTurn = useCallback(
    (text: string) => {
      if (labStatus !== "active") return;
      setVisualState("analizando");
      controller.sendTextTurn(text);
    },
    [controller, labStatus],
  );

  return {
    backendStatus,
    academicContext,
    labStatus,
    visualState,
    isMuted: controller.isMuted,
    errorMessage: controller.errorMessage ?? statusError,
    projectTitle,
    contextSummary,
    metrics: controller.metrics,
    transcripts: controller.transcripts,
    telemetryRef: controller.telemetryRef,
    setProjectTitle,
    setContextSummary,
    refreshStatus,
    startSession,
    stopSession,
    toggleMute: controller.toggleMute,
    manualInterrupt: controller.interrupt,
    sendTextTurn,
  };
}
