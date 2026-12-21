import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  IDLE_AURA_V2_TELEMETRY,
  type AuraV2AudioTelemetry,
  type AuraV2ScriptId,
  type AuraV2SelectedDocument,
  type AuraV2VoicePlaybackStatus,
} from "@/domain/models/auraV2";
import { validateFdcFile } from "@/domain/rules/fdcFileRules";
import {
  createInitialAuraV2Snapshot,
  transitionAuraV2State,
} from "@/domain/states/auraV2StateMachine";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import { AuraV2VoiceController } from "@/infrastructure/audio/AuraV2VoiceController";

function extractExtension(filename: string): string {
  const dotIdx = filename.lastIndexOf(".");
  return dotIdx >= 0 ? filename.slice(dotIdx).toLowerCase() : "";
}

export function useAuraV2Experience() {
  const [snapshot, dispatch] = useReducer(
    transitionAuraV2State,
    undefined,
    createInitialAuraV2Snapshot,
  );
  const [isMuted, setIsMuted] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<AuraV2VoicePlaybackStatus | null>(null);
  const [selectedDocument, setSelectedDocument] = useState<AuraV2SelectedDocument | null>(null);
  const [isSpeakingDocumentPrompt, setIsSpeakingDocumentPrompt] = useState(false);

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

  const playWelcome = useCallback(async () => {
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
      true,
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
  }, [getController]);

  const playDocumentPrompt = useCallback(
    async (scriptId: AuraV2ScriptId = "REQUEST_FDC_125") => {
      const controller = getController();
      setIsSpeakingDocumentPrompt(false);
      const outcome = await controller.playScript(
        scriptId,
        {
          onTelemetry: (frame) => {
            telemetryRef.current = frame;
          },
          onPlaybackStart: (status) => {
            if (!mountedRef.current) return;
            setVoiceStatus(status);
            setIsSpeakingDocumentPrompt(true);
            dispatch({ type: "DOCUMENT_PROMPT_STARTED" });
          },
        },
        {},
        false,
      );
      if (!mountedRef.current) return;
      setIsSpeakingDocumentPrompt(false);
      if (outcome === "tts" || outcome === "browser") {
        dispatch({ type: "DOCUMENT_PROMPT_ENDED" });
      } else if (outcome === "failed") {
        dispatch({
          type: "DOCUMENT_PROMPT_FAILED",
          reason: "No fue posible reproducir la solicitud de voz; puedes cargar tu F-DC-125.",
        });
      }
    },
    [getController],
  );

  useEffect(() => {
    mountedRef.current = true;
    const controller = getController();
    const startTimer = window.setTimeout(() => {
      if (!mountedRef.current || didAutoAttemptRef.current) return;
      didAutoAttemptRef.current = true;
      void playWelcome();
    }, 0);

    return () => {
      window.clearTimeout(startTimer);
      mountedRef.current = false;
      didAutoAttemptRef.current = false;
      controller.dispose();
      controllerRef.current = null;
      telemetryRef.current = IDLE_AURA_V2_TELEMETRY;
    };
  }, [getController, playWelcome]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      controllerRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleReplay = useCallback(() => {
    if (snapshot.isDocumentStage) {
      void playDocumentPrompt("REQUEST_FDC_125");
      return;
    }
    void playWelcome();
  }, [playDocumentPrompt, playWelcome, snapshot.isDocumentStage]);

  const handleContinue = useCallback(() => {
    controllerRef.current?.stop((frame) => {
      telemetryRef.current = frame;
    });
    setIsSpeakingDocumentPrompt(false);
    dispatch({ type: "CONTINUE" });
    void playDocumentPrompt("REQUEST_FDC_125");
  }, [playDocumentPrompt]);

  const handleFileChosen = useCallback((file: File) => {
    const validationError = validateFdcFile(file);
    if (validationError) {
      setSelectedDocument(null);
      dispatch({ type: "SELECT_DOCUMENT_INVALID", reason: validationError });
      return;
    }
    setSelectedDocument({
      file,
      name: file.name,
      sizeBytes: file.size,
      extension: extractExtension(file.name),
    });
    dispatch({ type: "SELECT_DOCUMENT_VALID" });
  }, []);

  const handleClearFile = useCallback(() => {
    setSelectedDocument(null);
    dispatch({ type: "CLEAR_DOCUMENT" });
  }, []);

  const handlePrepareAnalysis = useCallback(() => {
    controllerRef.current?.stop((frame) => {
      telemetryRef.current = frame;
    });
    setIsSpeakingDocumentPrompt(false);
    dispatch({ type: "PREPARE_ANALYSIS" });
  }, []);

  const handleBackToWelcome = useCallback(() => {
    controllerRef.current?.stop((frame) => {
      telemetryRef.current = frame;
    });
    setIsSpeakingDocumentPrompt(false);
    dispatch({ type: "BACK_TO_WELCOME" });
  }, []);

  return {
    stage: snapshot.stage,
    visualState: snapshot.visualState,
    isDocumentStage: snapshot.isDocumentStage,
    canContinue: snapshot.canContinue,
    lastNotice: snapshot.lastNotice,
    isMuted,
    isSpeakingDocumentPrompt,
    voiceStatus,
    selectedDocument,
    telemetryRef,
    handleToggleMute,
    handleReplay,
    handleActivateVoice: () => void playWelcome(),
    handleContinue,
    handleFileChosen,
    handleClearFile,
    handlePrepareAnalysis,
    handleBackToWelcome,
  };
}
