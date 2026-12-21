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
import {
  buildCompletedSpeechRequest,
  useAuraV2Analysis,
} from "@/presentation/hooks/useAuraV2Analysis";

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

  const stopSpeech = useCallback(() => {
    controllerRef.current?.stop((frame) => {
      telemetryRef.current = frame;
    });
    setIsSpeakingDocumentPrompt(false);
  }, []);

  const playContextScript = useCallback(
    async (
      scriptId: AuraV2ScriptId,
      params: Readonly<Record<string, string>> = {},
      isSummary = false,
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
            if (isSummary) {
              dispatch({ type: "SUMMARY_SPEECH_STARTED" });
            } else {
              setIsSpeakingDocumentPrompt(true);
            }
          },
        },
        params,
        false,
      );
      if (!mountedRef.current) return;
      if (isSummary) {
        dispatch({ type: "SUMMARY_SPEECH_ENDED" });
      } else {
        setIsSpeakingDocumentPrompt(false);
      }
      if (outcome === "failed" && scriptId === "REQUEST_FDC_125") {
        dispatch({
          type: "DOCUMENT_PROMPT_FAILED",
          reason: "No fue posible reproducir la solicitud de voz; puedes cargar tu F-DC-125.",
        });
      } else if (outcome === "tts" || outcome === "browser") {
        if (scriptId === "REQUEST_FDC_125") dispatch({ type: "DOCUMENT_PROMPT_ENDED" });
      }
    },
    [getController],
  );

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
    } else if (outcome === "failed") {
      setVoiceStatus({
        engine: "text-only",
        modelUsed: "none",
        fallbackReason: "audio_unavailable",
        voiceName: null,
        isLocalBrowserVoice: null,
      });
      dispatch({
        type: "SPEECH_FAILED",
        reason: "El audio no está disponible en este momento; puedes leer la presentación y pulsar Continuar.",
      });
    } else if (outcome === "tts" || outcome === "browser") {
      dispatch({ type: "SPEECH_ENDED" });
    }
  }, [getController]);

  const analysis = useAuraV2Analysis({
    onStart: () => dispatch({ type: "START_ANALYSIS" }),
    onCancel: () => dispatch({ type: "CANCEL_ANALYSIS" }),
    onSucceeded: () => dispatch({ type: "ANALYSIS_SUCCEEDED" }),
    onFailed: (reason) => dispatch({ type: "ANALYSIS_FAILED", reason }),
    onPlayScript: (scriptId, params, isSummary) => {
      void playContextScript(scriptId, params, isSummary);
    },
    onStopSpeech: stopSpeech,
  });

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

  const handleContinue = useCallback(() => {
    stopSpeech();
    dispatch({ type: "CONTINUE" });
    void playContextScript("REQUEST_FDC_125", {}, false);
  }, [playContextScript, stopSpeech]);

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
    stopSpeech();
    analysis.resetAnalysis();
    setSelectedDocument(null);
    dispatch({ type: "CLEAR_DOCUMENT" });
  }, [analysis, stopSpeech]);

  const handleStartAnalysis = useCallback(() => {
    if (!selectedDocument) return;
    void analysis.startAnalysis(selectedDocument.file);
  }, [analysis, selectedDocument]);

  const handleBackToWelcome = useCallback(() => {
    analysis.resetAnalysis();
    stopSpeech();
    dispatch({ type: "BACK_TO_WELCOME" });
  }, [analysis, stopSpeech]);

  return {
    stage: snapshot.stage,
    visualState: snapshot.visualState,
    isDocumentStage: snapshot.isDocumentStage,
    isSummarySpeaking: snapshot.isSummarySpeaking,
    canContinue: snapshot.canContinue,
    lastNotice: snapshot.lastNotice,
    isMuted,
    isSpeakingDocumentPrompt,
    voiceStatus,
    selectedDocument,
    progress: analysis.progress,
    analysisResult: analysis.analysisResult,
    completedDocId: analysis.completedDocId,
    metadataStatus: analysis.metadataStatus,
    telemetryRef,
    handleToggleMute,
    handleReplay: () => {
      if (snapshot.stage === "ANALYZING_DOCUMENT") return;
      if (snapshot.stage === "DOCUMENT_SUMMARY") {
        const speech = buildCompletedSpeechRequest(analysis.analysisResult);
        void playContextScript(speech.scriptId, speech.params, true);
      } else if (snapshot.isDocumentStage) {
        void playContextScript("REQUEST_FDC_125", {}, false);
      } else {
        void playWelcome();
      }
    },
    handleActivateVoice: () => void playWelcome(),
    handleContinue,
    handleFileChosen,
    handleClearFile,
    handleStartAnalysis,
    handleCancelAnalysis: analysis.cancelAnalysis,
    handleRetryMetadata: analysis.retryMetadata,
    handleBackToWelcome,
  };
}
