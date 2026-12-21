import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { AuraV2ScriptId, AuraV2SelectedDocument } from "@/domain/models/auraV2";
import { validateFdcFile } from "@/domain/rules/fdcFileRules";
import {
  createInitialAuraV2Snapshot,
  transitionAuraV2State,
} from "@/domain/states/auraV2StateMachine";
import {
  buildCompletedSpeechRequest,
  buildReadyConfirmationSpeechRequest,
  useAuraV2Analysis,
} from "@/presentation/hooks/useAuraV2Analysis";
import { useAuraV2Confirmation } from "@/presentation/hooks/useAuraV2Confirmation";
import { useAuraV2VoicePlayback } from "@/presentation/hooks/useAuraV2VoicePlayback";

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
  const [selectedDocument, setSelectedDocument] = useState<AuraV2SelectedDocument | null>(null);

  const mountedRef = useRef(true);
  const didAutoAttemptRef = useRef(false);
  const stageRef = useRef(snapshot.stage);
  stageRef.current = snapshot.stage;

  const voice = useAuraV2VoicePlayback();
  const playReadyPromptRef = useRef<() => Promise<void>>(async () => {});
  const confirmRef = useRef<ReturnType<typeof useAuraV2Confirmation> | null>(null);

  const settleConfirmation = useCallback(
    (eventType: "CONFIRM_READY" | "REQUEST_MORE_TIME") => {
      voice.stopSpeech();
      confirmRef.current?.stopListening("paused");
      dispatch({ type: eventType });
    },
    [voice],
  );

  const confirmation = useAuraV2Confirmation({
    onListeningChange: (listening) => {
      if (!mountedRef.current || stageRef.current !== "AWAITING_READY_CONFIRM") return;
      dispatch({ type: listening ? "CONFIRM_LISTENING_STARTED" : "CONFIRM_LISTENING_STOPPED" });
    },
    onIntent: (intent) => {
      if (!mountedRef.current || stageRef.current !== "AWAITING_READY_CONFIRM") return;
      if (intent === "affirmative") settleConfirmation("CONFIRM_READY");
      else if (intent === "negative") settleConfirmation("REQUEST_MORE_TIME");
      else dispatch({ type: "CONFIRM_AMBIGUOUS" });
    },
  });
  confirmRef.current = confirmation;

  const playContextScript = useCallback(
    async (
      scriptId: AuraV2ScriptId,
      params: Readonly<Record<string, string>> = {},
      isSummary = false,
    ) => {
      const outcome = await voice.playScript(scriptId, params, {
        trackAsDocumentPrompt: !isSummary,
        hooks: {
          onStarted: () => {
            if (isSummary) dispatch({ type: "SUMMARY_SPEECH_STARTED" });
          },
          onFinished: () => {
            if (isSummary) dispatch({ type: "SUMMARY_SPEECH_ENDED" });
          },
          onFailed: () => {
            if (isSummary) dispatch({ type: "SUMMARY_SPEECH_ENDED" });
          },
        },
      });
      if (!mountedRef.current) return;

      if (scriptId === "REQUEST_FDC_125") {
        if (outcome === "failed") {
          dispatch({
            type: "DOCUMENT_PROMPT_FAILED",
            reason: "No fue posible reproducir la solicitud de voz; puedes cargar tu F-DC-125.",
          });
        } else if (outcome === "tts" || outcome === "browser") {
          dispatch({ type: "DOCUMENT_PROMPT_ENDED" });
        }
        return;
      }

      if (
        isSummary &&
        outcome !== "cancelled" &&
        metadataStatusRef.current === "ready" &&
        stageRef.current === "DOCUMENT_SUMMARY"
      ) {
        dispatch({ type: "ENTER_READY_CONFIRM" });
        await playReadyPromptRef.current();
      }
    },
    [voice],
  );

  const playWelcome = useCallback(async () => {
    dispatch({ type: "REQUEST_WELCOME_SPEECH" });
    const outcome = await voice.playScript("WELCOME_INTRO", {}, {
      allowAutoplayBlocked: true,
      hooks: {
        onStarted: () => dispatch({ type: "SPEECH_STARTED" }),
      },
    });
    if (!mountedRef.current) return;
    if (outcome === "blocked") {
      dispatch({ type: "AUTOPLAY_BLOCKED" });
    } else if (outcome === "failed") {
      voice.markAudioUnavailable();
      dispatch({
        type: "SPEECH_FAILED",
        reason: "El audio no está disponible en este momento; puedes leer la presentación y pulsar Continuar.",
      });
    } else if (outcome === "tts" || outcome === "browser") {
      dispatch({ type: "SPEECH_ENDED" });
    }
  }, [voice]);

  const analysis = useAuraV2Analysis({
    onStart: () => dispatch({ type: "START_ANALYSIS" }),
    onCancel: () => dispatch({ type: "CANCEL_ANALYSIS" }),
    onSucceeded: () => dispatch({ type: "ANALYSIS_SUCCEEDED" }),
    onFailed: (reason) => dispatch({ type: "ANALYSIS_FAILED", reason }),
    onPlayScript: (scriptId, params, isSummary) => {
      void playContextScript(scriptId, params, isSummary);
    },
    onStopSpeech: voice.stopSpeech,
  });

  const metadataStatusRef = useRef(analysis.metadataStatus);
  metadataStatusRef.current = analysis.metadataStatus;
  const analysisResultRef = useRef(analysis.analysisResult);
  analysisResultRef.current = analysis.analysisResult;

  playReadyPromptRef.current = async () => {
    confirmation.stopListening("idle");
    const req = buildReadyConfirmationSpeechRequest(analysisResultRef.current);
    const outcome = await voice.playScript(req.scriptId, req.params, {
      hooks: {
        onStarted: () => dispatch({ type: "CONFIRM_SPEECH_STARTED" }),
      },
    });
    if (!mountedRef.current) return;
    dispatch({ type: "CONFIRM_SPEECH_ENDED" });
    if (outcome !== "cancelled" && stageRef.current === "AWAITING_READY_CONFIRM") {
      confirmation.startListening();
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    const timer = window.setTimeout(() => {
      if (!mountedRef.current || didAutoAttemptRef.current) return;
      didAutoAttemptRef.current = true;
      void playWelcome();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      mountedRef.current = false;
      didAutoAttemptRef.current = false;
    };
  }, [playWelcome]);

  const handleClearFile = useCallback(() => {
    voice.stopSpeech();
    confirmation.reset();
    analysis.resetAnalysis();
    setSelectedDocument(null);
    dispatch({ type: "CLEAR_DOCUMENT" });
  }, [analysis, confirmation, voice]);

  const handleBackToWelcome = useCallback(() => {
    analysis.resetAnalysis();
    confirmation.reset();
    voice.stopSpeech();
    dispatch({ type: "BACK_TO_WELCOME" });
  }, [analysis, confirmation, voice]);

  const readySpeechParams = useMemo(
    () => buildReadyConfirmationSpeechRequest(analysis.analysisResult).params,
    [analysis.analysisResult],
  );

  return {
    ...snapshot,
    isMuted: voice.isMuted,
    isSpeakingDocumentPrompt: voice.isSpeakingDocumentPrompt,
    voiceStatus: voice.voiceStatus,
    telemetryRef: voice.telemetryRef,
    selectedDocument,
    progress: analysis.progress,
    analysisResult: analysis.analysisResult,
    completedDocId: analysis.completedDocId,
    metadataStatus: analysis.metadataStatus,
    readySpeechParams,
    confirmMicStatus: confirmation.micStatus,
    confirmMicSupported: confirmation.isSupported,
    confirmInterimTranscript: confirmation.interimTranscript,
    handleToggleMute: voice.toggleMute,
    handleReplay: () => {
      if (snapshot.stage === "ANALYZING_DOCUMENT" || snapshot.stage === "PREPARING_DEFENSE") return;
      if (snapshot.stage === "AWAITING_READY_CONFIRM") void playReadyPromptRef.current();
      else if (snapshot.stage === "DOCUMENT_SUMMARY") {
        const speech = buildCompletedSpeechRequest(analysis.analysisResult);
        void playContextScript(speech.scriptId, speech.params, true);
      } else if (snapshot.isDocumentStage) void playContextScript("REQUEST_FDC_125", {}, false);
      else void playWelcome();
    },
    handleActivateVoice: () => void playWelcome(),
    handleContinue: () => {
      voice.stopSpeech();
      confirmation.reset();
      dispatch({ type: "CONTINUE" });
      void playContextScript("REQUEST_FDC_125", {}, false);
    },
    handleFileChosen: (file: File) => {
      const error = validateFdcFile(file);
      if (error) {
        setSelectedDocument(null);
        dispatch({ type: "SELECT_DOCUMENT_INVALID", reason: error });
        return;
      }
      setSelectedDocument({ file, name: file.name, sizeBytes: file.size, extension: extractExtension(file.name) });
      dispatch({ type: "SELECT_DOCUMENT_VALID" });
    },
    handleClearFile,
    handleStartAnalysis: () => { if (selectedDocument) void analysis.startAnalysis(selectedDocument.file); },
    handleCancelAnalysis: analysis.cancelAnalysis,
    handleRetryMetadata: analysis.retryMetadata,
    handleConfirmReady: () => settleConfirmation("CONFIRM_READY"),
    handleNeedMoreTime: () => settleConfirmation("REQUEST_MORE_TIME"),
    handleStartConfirmMic: confirmation.startListening,
    handleStopConfirmMic: () => confirmation.stopListening("paused"),
    handleBackToWelcome,
  };
}
