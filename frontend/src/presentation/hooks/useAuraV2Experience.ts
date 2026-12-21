import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  IDLE_AURA_V2_TELEMETRY,
  type AuraV2AudioTelemetry,
  type AuraV2VoicePlaybackStatus,
} from "@/domain/models/auraV2";
import {
  createInitialAuraV2Snapshot,
  transitionAuraV2State,
} from "@/domain/states/auraV2StateMachine";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import { AuraV2VoiceController } from "@/infrastructure/audio/AuraV2VoiceController";

export function useAuraV2Experience() {
  const [snapshot, dispatch] = useReducer(
    transitionAuraV2State,
    undefined,
    createInitialAuraV2Snapshot,
  );
  const [isMuted, setIsMuted] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<AuraV2VoicePlaybackStatus | null>(null);

  const telemetryRef = useRef<AuraV2AudioTelemetry>(IDLE_AURA_V2_TELEMETRY);
  const controllerRef = useRef<AuraV2VoiceController | null>(null);
  const mountedRef = useRef(true);
  const didAutoAttemptRef = useRef(false);

  const getController = useCallback(() => {
    if (!controllerRef.current) {
      controllerRef.current = new AuraV2VoiceController(tutoiaApi);
    }
    return controllerRef.current;
  }, []);

  const runWelcomeSpeech = useCallback(
    async (allowPreloaded: boolean) => {
      const controller = getController();
      dispatch({ type: "REQUEST_WELCOME_SPEECH" });

      const outcome = await controller.playScript(
        "WELCOME_INTRO",
        {
          onTelemetry: (frame) => {
            telemetryRef.current = frame;
          },
          onPlaybackStart: (status) => {
            if (!mountedRef.current) return;
            setVoiceStatus(status);
            dispatch({ type: "SPEECH_STARTED" });
          },
        },
        {},
        allowPreloaded,
      );

      if (!mountedRef.current) return;
      if (outcome === "blocked") {
        dispatch({ type: "AUTOPLAY_BLOCKED" });
        return;
      }
      if (outcome === "failed") {
        setVoiceStatus({
          engine: "text-only",
          modelUsed: "none",
          fallbackReason: "audio_unavailable",
          voiceName: null,
          isLocalBrowserVoice: null,
        });
        dispatch({
          type: "SPEECH_FAILED",
          reason:
            "El audio no está disponible en este momento; puedes leer la presentación y pulsar Continuar.",
        });
        return;
      }
      if (outcome === "tts" || outcome === "browser") {
        dispatch({ type: "SPEECH_ENDED" });
      }
    },
    [getController],
  );

  useEffect(() => {
    mountedRef.current = true;
    const controller = getController();
    // Diferir un tick evita la doble síntesis HTTP durante montaje/desmontaje de React StrictMode.
    const startTimer = window.setTimeout(() => {
      if (!mountedRef.current || didAutoAttemptRef.current) return;
      didAutoAttemptRef.current = true;
      void runWelcomeSpeech(true);
    }, 0);

    return () => {
      window.clearTimeout(startTimer);
      mountedRef.current = false;
      didAutoAttemptRef.current = false;
      controller.dispose();
      controllerRef.current = null;
      telemetryRef.current = IDLE_AURA_V2_TELEMETRY;
    };
  }, [getController, runWelcomeSpeech]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      controllerRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleReplay = useCallback(() => {
    void runWelcomeSpeech(false);
  }, [runWelcomeSpeech]);

  const handleActivateVoice = useCallback(() => {
    void runWelcomeSpeech(true);
  }, [runWelcomeSpeech]);

  const handleContinue = useCallback(() => {
    controllerRef.current?.stop((frame) => {
      telemetryRef.current = frame;
    });
    dispatch({ type: "CONTINUE" });
  }, []);

  const handleBackToWelcome = useCallback(() => {
    dispatch({ type: "BACK_TO_WELCOME" });
  }, []);

  return {
    stage: snapshot.stage,
    visualState: snapshot.visualState,
    canContinue: snapshot.canContinue,
    lastNotice: snapshot.lastNotice,
    isMuted,
    voiceStatus,
    telemetryRef,
    handleToggleMute,
    handleReplay,
    handleActivateVoice,
    handleContinue,
    handleBackToWelcome,
  };
}
