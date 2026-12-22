import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { AuraV2ScriptId } from "@/domain/models/auraV2";
import type { FdcDocumentResult } from "@/domain/models/fdc";
import { createInitialAuraV2Snapshot, transitionAuraV2State } from "@/domain/states/auraV2StateMachine";
import {
  buildCompletedSpeechRequest,
  buildReadyConfirmationSpeechRequest,
  useAuraV2Analysis,
} from "@/presentation/hooks/useAuraV2Analysis";
import { useAuraV2Confirmation } from "@/presentation/hooks/useAuraV2Confirmation";
import { useAuraV2DefenseSession } from "@/presentation/hooks/useAuraV2DefenseSession";
import { useAuraV2DocumentSelection } from "@/presentation/hooks/useAuraV2DocumentSelection";
import { useAuraV2OralCapture } from "@/presentation/hooks/useAuraV2OralCapture";
import { useAuraV2VoicePlayback } from "@/presentation/hooks/useAuraV2VoicePlayback";

export function useAuraV2Experience() {
  const [snapshot, dispatch] = useReducer(transitionAuraV2State, undefined, createInitialAuraV2Snapshot);
  const [isConfirmVoiceActive, setIsConfirmVoiceActive] = useState(false);

  const docCallbacks = useMemo(
    () => ({
      onValid: () => dispatch({ type: "SELECT_DOCUMENT_VALID" }),
      onInvalid: (reason: string) => dispatch({ type: "SELECT_DOCUMENT_INVALID", reason }),
    }),
    [],
  );
  const { selectedDocument, handleFileChosen, clearSelectedDocument } = useAuraV2DocumentSelection(docCallbacks);

  const mountedRef = useRef(true);
  const didAutoAttemptRef = useRef(false);
  const stageRef = useRef(snapshot.stage);
  stageRef.current = snapshot.stage;
  const confirmVoiceActiveRef = useRef(false);
  const confirmPromptRunIdRef = useRef(0);

  const voice = useAuraV2VoicePlayback();
  const { playScript, playSessionSpeech, stopSpeech, markAudioUnavailable, toggleMute } = voice;
  const playReadyPromptRef = useRef<(doc: FdcDocumentResult | null) => Promise<void>>(async () => {});
  const confirmRef = useRef<ReturnType<typeof useAuraV2Confirmation> | null>(null);
  const startDefenseRef = useRef<(docId: string) => Promise<void>>(async () => {});
  const completedDocIdRef = useRef<string | null>(null);

  const invalidateConfirmVoice = useCallback(() => {
    confirmPromptRunIdRef.current += 1;
    confirmVoiceActiveRef.current = false;
    setIsConfirmVoiceActive(false);
  }, []);

  const settleConfirmation = useCallback(
    (eventType: "CONFIRM_READY" | "REQUEST_MORE_TIME") => {
      invalidateConfirmVoice();
      stopSpeech();
      confirmRef.current?.stopListening("paused");
      dispatch({ type: eventType });
      if (eventType === "CONFIRM_READY") {
        const docId = completedDocIdRef.current ?? analysisResultRef.current?.documentId ?? null;
        if (docId) {
          void startDefenseRef.current(docId);
        } else {
          dispatch({
            type: "DEFENSE_SESSION_FAILED",
            reason: "No se encontró el identificador del documento analizado. Vuelve a cargar el F-DC-125.",
          });
        }
      }
    },
    [invalidateConfirmVoice, stopSpeech],
  );

  const confirmation = useAuraV2Confirmation({
    onListeningChange: (listening) => {
      if (!mountedRef.current || stageRef.current !== "AWAITING_READY_CONFIRM") return;
      if (listening && confirmVoiceActiveRef.current) return;
      dispatch({ type: listening ? "CONFIRM_LISTENING_STARTED" : "CONFIRM_LISTENING_STOPPED" });
    },
    onIntent: (intent) => {
      if (!mountedRef.current || stageRef.current !== "AWAITING_READY_CONFIRM" || confirmVoiceActiveRef.current) return;
      if (intent === "affirmative") settleConfirmation("CONFIRM_READY");
      else if (intent === "negative") settleConfirmation("REQUEST_MORE_TIME");
      else dispatch({ type: "CONFIRM_AMBIGUOUS" });
    },
  });
  confirmRef.current = confirmation;
  const { reset: resetConfirmation, startListening: rawStartListening, stopListening } = confirmation;

  const startConfirmListeningSafe = useCallback(() => {
    if (confirmVoiceActiveRef.current || stageRef.current !== "AWAITING_READY_CONFIRM") return;
    rawStartListening();
  }, [rawStartListening]);

  const playContextScript = useCallback(
    async (
      scriptId: AuraV2ScriptId,
      params: Readonly<Record<string, string>> = {},
      isSummary = false,
      readyDoc: FdcDocumentResult | null = null,
    ) => {
      const outcome = await playScript(scriptId, params, {
        trackAsDocumentPrompt: !isSummary,
        hooks: {
          onStarted: () => { if (isSummary) dispatch({ type: "SUMMARY_SPEECH_STARTED" }); },
          onFinished: () => { if (isSummary) dispatch({ type: "SUMMARY_SPEECH_ENDED" }); },
          onFailed: () => { if (isSummary) dispatch({ type: "SUMMARY_SPEECH_ENDED" }); },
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

      const verifiedDoc = readyDoc ?? (metadataStatusRef.current === "ready" ? analysisResultRef.current : null);
      if (isSummary && outcome !== "cancelled" && verifiedDoc && stageRef.current === "DOCUMENT_SUMMARY") {
        dispatch({ type: "ENTER_READY_CONFIRM" });
        stageRef.current = "AWAITING_READY_CONFIRM";
        await playReadyPromptRef.current(verifiedDoc);
      }
    },
    [playScript],
  );

  const playWelcome = useCallback(async () => {
    dispatch({ type: "REQUEST_WELCOME_SPEECH" });
    const outcome = await playScript("WELCOME_INTRO", {}, {
      allowAutoplayBlocked: true,
      hooks: { onStarted: () => dispatch({ type: "SPEECH_STARTED" }) },
    });
    if (!mountedRef.current) return;
    if (outcome === "blocked") {
      dispatch({ type: "AUTOPLAY_BLOCKED" });
    } else if (outcome === "failed") {
      markAudioUnavailable();
      dispatch({
        type: "SPEECH_FAILED",
        reason: "El audio no está disponible en este momento; puedes leer la presentación y pulsar Continuar.",
      });
    } else if (outcome === "tts" || outcome === "browser") {
      dispatch({ type: "SPEECH_ENDED" });
    }
  }, [playScript, markAudioUnavailable]);

  const analysis = useAuraV2Analysis({
    onStart: () => dispatch({ type: "START_ANALYSIS" }),
    onCancel: () => dispatch({ type: "CANCEL_ANALYSIS" }),
    onSucceeded: () => dispatch({ type: "ANALYSIS_SUCCEEDED" }),
    onFailed: (reason) => dispatch({ type: "ANALYSIS_FAILED", reason }),
    onPlayScript: (scriptId, params, isSummary, readyDoc) => {
      void playContextScript(scriptId, params, isSummary, readyDoc ?? null);
    },
    onStopSpeech: stopSpeech,
  });
  const { resetAnalysis, startAnalysis, cancelAnalysis, retryMetadata } = analysis;

  const metadataStatusRef = useRef(analysis.metadataStatus);
  metadataStatusRef.current = analysis.metadataStatus;
  const analysisResultRef = useRef(analysis.analysisResult);
  analysisResultRef.current = analysis.analysisResult;
  completedDocIdRef.current = analysis.completedDocId;

  const hasCapturedRef = useRef(false);

  const defense = useAuraV2DefenseSession({
    playScript,
    playSessionSpeech,
    stopSpeech,
    onIntroStarted: () => dispatch({ type: "DEFENSE_INTRO_STARTED" }),
    onIntroEnded: () => dispatch({ type: "DEFENSE_INTRO_ENDED" }),
    onSessionReady: () => dispatch({ type: "DEFENSE_SESSION_READY" }),
    onSessionFailed: (reason) => dispatch({ type: "DEFENSE_SESSION_FAILED", reason }),
    onQuestionSpeechStarted: () => dispatch({ type: "DEFENSE_QUESTION_SPEECH_STARTED" }),
    onQuestionSpeechEnded: () =>
      dispatch({ type: "DEFENSE_QUESTION_SPEECH_ENDED", hasCapturedAnswer: hasCapturedRef.current }),
    onQuestionAudioUnavailable: (reason) => dispatch({ type: "DEFENSE_QUESTION_AUDIO_UNAVAILABLE", reason }),
  });
  startDefenseRef.current = defense.startDefense;
  const { resetDefense, cancelDefense, replayActiveQuestion, clearAudioIssue } = defense;

  const oralCapture = useAuraV2OralCapture({
    isAuraSpeaking: () =>
      snapshot.isSummarySpeaking || defense.isVoiceBusy || stageRef.current === "PREPARING_DEFENSE",
    canCaptureStage: () =>
      stageRef.current === "DEFENSE_READY_TO_LISTEN" ||
      stageRef.current === "DEFENSE_ANSWER_CAPTURED" ||
      stageRef.current === "DEFENSE_REQUESTING_PERMISSION",
    onTelemetry: (frame) => {
      voice.telemetryRef.current = frame;
    },
    onRequestingPermission: () => dispatch({ type: "DEFENSE_CAPTURE_REQUESTING" }),
    onStarted: () => dispatch({ type: "DEFENSE_CAPTURE_STARTED" }),
    onProcessing: () => dispatch({ type: "DEFENSE_CAPTURE_PROCESSING" }),
    onCaptured: () => dispatch({ type: "DEFENSE_CAPTURE_COMPLETED" }),
    onCancelled: () => dispatch({ type: "DEFENSE_CAPTURE_CANCELLED" }),
    onError: (reason) => dispatch({ type: "DEFENSE_CAPTURE_FAILED", reason }),
  });
  const { resetCapture, cancelActiveCapture } = oralCapture;
  hasCapturedRef.current = oralCapture.capturedClip !== null;

  playReadyPromptRef.current = async (doc: FdcDocumentResult | null) => {
    const runId = ++confirmPromptRunIdRef.current;
    confirmVoiceActiveRef.current = true;
    setIsConfirmVoiceActive(true);
    stopListening("idle");
    const req = buildReadyConfirmationSpeechRequest(doc);
    let outcome: string = "failed";
    try {
      outcome = await playScript(req.scriptId, req.params, {
        hooks: {
          onStarted: () => {
            if (confirmPromptRunIdRef.current === runId) dispatch({ type: "CONFIRM_SPEECH_STARTED" });
          },
        },
      });
    } finally {
      if (mountedRef.current && confirmPromptRunIdRef.current === runId) {
        confirmVoiceActiveRef.current = false;
        setIsConfirmVoiceActive(false);
        dispatch({ type: "CONFIRM_SPEECH_ENDED" });
      }
    }
    if (!mountedRef.current || confirmPromptRunIdRef.current !== runId) return;
    if ((outcome === "tts" || outcome === "browser") && stageRef.current === "AWAITING_READY_CONFIRM") {
      startConfirmListeningSafe();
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
      confirmPromptRunIdRef.current += 1;
      confirmVoiceActiveRef.current = false;
    };
  }, [playWelcome]);

  const resetStageResources = useCallback(() => {
    invalidateConfirmVoice();
    stopSpeech();
    resetConfirmation();
    resetCapture();
    resetDefense();
    resetAnalysis();
  }, [invalidateConfirmVoice, resetAnalysis, resetCapture, resetConfirmation, resetDefense, stopSpeech]);

  const handleClearFile = useCallback(() => {
    resetStageResources();
    clearSelectedDocument();
    dispatch({ type: "CLEAR_DOCUMENT" });
  }, [clearSelectedDocument, resetStageResources]);

  const handleBackToWelcome = useCallback(() => {
    resetStageResources();
    dispatch({ type: "BACK_TO_WELCOME" });
  }, [resetStageResources]);

  const readySpeechParams = useMemo(
    () => buildReadyConfirmationSpeechRequest(analysis.analysisResult).params,
    [analysis.analysisResult],
  );

  return {
    ...snapshot,
    isMuted: voice.isMuted,
    isSpeakingDocumentPrompt: voice.isSpeakingDocumentPrompt,
    isConfirmVoiceActive,
    voiceStatus: voice.voiceStatus,
    telemetryRef: voice.telemetryRef,
    selectedDocument,
    progress: analysis.progress,
    analysisResult: analysis.analysisResult,
    completedDocId: analysis.completedDocId,
    metadataStatus: analysis.metadataStatus,
    defenseSession: defense.defenseSession,
    isDefenseVoiceBusy: defense.isVoiceBusy,
    defenseAudioIssue: defense.audioIssue,
    oralCapture,
    readySpeechParams,
    confirmMicStatus: confirmation.micStatus,
    confirmMicSupported: confirmation.isSupported,
    confirmInterimTranscript: confirmation.interimTranscript,
    handleToggleMute: toggleMute,
    handleReplay: () => {
      if (
        snapshot.stage === "ANALYZING_DOCUMENT" ||
        snapshot.stage === "PREPARING_DEFENSE" ||
        snapshot.stage === "DEFENSE_ERROR" ||
        snapshot.stage === "DEFENSE_REQUESTING_PERMISSION" ||
        snapshot.stage === "DEFENSE_LISTENING" ||
        snapshot.stage === "DEFENSE_PROCESSING_AUDIO"
      ) {
        return;
      }
      if (snapshot.stage === "DEFENSE_ACTIVE" || snapshot.stage === "DEFENSE_READY_TO_LISTEN" || snapshot.stage === "DEFENSE_ANSWER_CAPTURED") {
        cancelActiveCapture();
        replayActiveQuestion();
      } else if (snapshot.stage === "AWAITING_READY_CONFIRM") {
        void playReadyPromptRef.current(analysis.analysisResult);
      } else if (snapshot.stage === "DOCUMENT_SUMMARY") {
        const speech = buildCompletedSpeechRequest(analysis.analysisResult);
        void playContextScript(speech.scriptId, speech.params, true, analysis.analysisResult);
      } else if (snapshot.isDocumentStage) void playContextScript("REQUEST_FDC_125", {}, false);
      else void playWelcome();
    },
    handleActivateVoice: () => void playWelcome(),
    handleContinue: () => {
      invalidateConfirmVoice();
      stopSpeech();
      resetConfirmation();
      resetCapture();
      resetDefense();
      dispatch({ type: "CONTINUE" });
      void playContextScript("REQUEST_FDC_125", {}, false);
    },
    handleFileChosen,
    handleClearFile,
    handleStartAnalysis: () => { if (selectedDocument) void startAnalysis(selectedDocument.file); },
    handleCancelAnalysis: cancelAnalysis,
    handleRetryMetadata: retryMetadata,
    handleConfirmReady: () => settleConfirmation("CONFIRM_READY"),
    handleNeedMoreTime: () => settleConfirmation("REQUEST_MORE_TIME"),
    handleStartConfirmMic: startConfirmListeningSafe,
    handleStopConfirmMic: () => stopListening("paused"),
    handleCancelDefense: cancelDefense,
    handleRetryDefense: () => {
      const docId = completedDocIdRef.current ?? analysisResultRef.current?.documentId ?? null;
      if (!docId) return;
      dispatch({ type: "DEFENSE_RETRY" });
      void startDefenseRef.current(docId);
    },
    handleReplayDefenseQuestion: () => {
      cancelActiveCapture();
      replayActiveQuestion();
    },
    handleContinueReadingDefense: () => {
      clearAudioIssue();
      dispatch({ type: "DEFENSE_CONTINUE_READING" });
    },
    handleBackToWelcome,
  };
}
