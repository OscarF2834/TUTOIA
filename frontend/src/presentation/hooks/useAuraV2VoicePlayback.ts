import { useCallback, useEffect, useRef, useState } from "react";
import {
  IDLE_AURA_V2_TELEMETRY,
  type AuraV2AudioTelemetry,
  type AuraV2ScriptId,
  type AuraV2VoicePlaybackStatus,
} from "@/domain/models/auraV2";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import { AuraV2VoiceController } from "@/infrastructure/audio/AuraV2VoiceController";

export interface PlayScriptHooks {
  readonly onStarted?: () => void;
  readonly onFinished?: (outcome: string) => void;
  readonly onFailed?: () => void;
}

export function useAuraV2VoicePlayback() {
  const [isMuted, setIsMuted] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<AuraV2VoicePlaybackStatus | null>(null);
  const [isSpeakingDocumentPrompt, setIsSpeakingDocumentPrompt] = useState(false);

  const telemetryRef = useRef<AuraV2AudioTelemetry>(IDLE_AURA_V2_TELEMETRY);
  const controllerRef = useRef<AuraV2VoiceController | null>(null);
  const mountedRef = useRef(true);

  const getController = useCallback(() => {
    if (!controllerRef.current) {
      controllerRef.current = new AuraV2VoiceController(tutoiaApi);
    }
    return controllerRef.current;
  }, []);

  const stopSpeech = useCallback(() => {
    controllerRef.current?.stop((frame) => {
      telemetryRef.current = frame;
    });
    setIsSpeakingDocumentPrompt(false);
  }, []);

  const playScript = useCallback(
    async (
      scriptId: AuraV2ScriptId,
      params: Readonly<Record<string, string>> = {},
      options: {
        trackAsDocumentPrompt?: boolean;
        allowAutoplayBlocked?: boolean;
        hooks?: PlayScriptHooks;
      } = {},
    ) => {
      const controller = getController();
      const outcome = await controller.playScript(
        scriptId,
        {
          onTelemetry: (frame) => {
            telemetryRef.current = frame;
          },
          onPlaybackStart: (status) => {
            if (!mountedRef.current) return;
            setVoiceStatus(status);
            if (options.trackAsDocumentPrompt) {
              setIsSpeakingDocumentPrompt(true);
            }
            options.hooks?.onStarted?.();
          },
        },
        params,
        Boolean(options.allowAutoplayBlocked),
      );

      if (!mountedRef.current) return "cancelled" as const;
      if (options.trackAsDocumentPrompt) {
        setIsSpeakingDocumentPrompt(false);
      }
      if (outcome === "failed") {
        options.hooks?.onFailed?.();
      } else {
        options.hooks?.onFinished?.(outcome);
      }
      return outcome;
    },
    [getController],
  );

  const playSessionSpeech = useCallback(
    async (
      sessionId: string,
      fallbackText: string,
      hooks?: PlayScriptHooks,
    ) => {
      const controller = getController();
      const outcome = await controller.playSessionSpeech(sessionId, fallbackText, {
        onTelemetry: (frame) => {
          telemetryRef.current = frame;
        },
        onPlaybackStart: (status) => {
          if (!mountedRef.current) return;
          setVoiceStatus(status);
          hooks?.onStarted?.();
        },
      });
      if (!mountedRef.current) return "cancelled" as const;
      if (outcome === "failed") {
        hooks?.onFailed?.();
      } else {
        hooks?.onFinished?.(outcome);
      }
      return outcome;
    },
    [getController],
  );

  const playClosingSpeech = useCallback(
    async (
      sessionId: string,
      fallbackText: string,
      hooks?: PlayScriptHooks,
    ) => {
      const controller = getController();
      const outcome = await controller.playClosingSpeech(sessionId, fallbackText, {
        onTelemetry: (frame) => {
          telemetryRef.current = frame;
        },
        onPlaybackStart: (status) => {
          if (!mountedRef.current) return;
          setVoiceStatus(status);
          hooks?.onStarted?.();
        },
      });
      if (!mountedRef.current) return "cancelled" as const;
      if (outcome === "failed") {
        hooks?.onFailed?.();
      } else {
        hooks?.onFinished?.(outcome);
      }
      return outcome;
    },
    [getController],
  );

  const markAudioUnavailable = useCallback(() => {
    setVoiceStatus({
      engine: "text-only",
      modelUsed: "none",
      fallbackReason: "audio_unavailable",
      voiceName: null,
      isLocalBrowserVoice: null,
    });
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      controllerRef.current?.setMuted(next);
      return next;
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const controller = getController();
    return () => {
      mountedRef.current = false;
      controller.dispose();
      controllerRef.current = null;
      telemetryRef.current = IDLE_AURA_V2_TELEMETRY;
    };
  }, [getController]);

  return {
    isMuted,
    voiceStatus,
    isSpeakingDocumentPrompt,
    telemetryRef,
    playScript,
    playSessionSpeech,
    playClosingSpeech,
    stopSpeech,
    toggleMute,
    markAudioUnavailable,
  };
}
