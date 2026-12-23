import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { AuraV2ScriptId, AuraV2Stage } from "@/domain/models/auraV2";
import type {
  AuraV2LiveBackendStatus,
  AuraV2LiveControllerStatus,
  AuraV2LiveNativeStage,
  AuraV2LiveSubtitleView,
  AuraV2LiveUserIntent,
} from "@/domain/models/auraV2Live";
import {
  resolveDefenseStudentStatus,
  type DefenseStudentStatus,
  type LiveDefenseTurnPhase,
} from "@/domain/rules/auraV2LiveDefenseRules";
import type { FdcDocumentResult } from "@/domain/models/fdc";
import { createInitialAuraV2Snapshot, transitionAuraV2State } from "@/domain/states/auraV2StateMachine";
import { fetchAuraV2LiveStatus } from "@/infrastructure/api/auraV2LiveClient";
import {
  buildCompletedSpeechRequest,
  buildReadyConfirmationSpeechRequest,
  useAuraV2Analysis,
} from "@/presentation/hooks/useAuraV2Analysis";
import { useAuraV2Confirmation } from "@/presentation/hooks/useAuraV2Confirmation";
import { useAuraV2DefenseFlow } from "@/presentation/hooks/useAuraV2DefenseFlow";
import { useAuraV2DocumentSelection } from "@/presentation/hooks/useAuraV2DocumentSelection";
import { useAuraV2LiveController } from "@/presentation/hooks/useAuraV2LiveController";
import { useAuraV2LiveDefenseTurn } from "@/presentation/hooks/useAuraV2LiveDefenseTurn";
import { useAuraV2VoicePlayback } from "@/presentation/hooks/useAuraV2VoicePlayback";

export interface AuraV2NativeLiveModeView {
  readonly available: boolean;
  readonly active: boolean;
  readonly connecting: boolean;
  readonly fallbackActive: boolean;
  readonly voiceName: string;
  readonly status: AuraV2LiveControllerStatus;
  readonly isMuted: boolean;
  readonly isAuraSpeaking: boolean;
  readonly isUserSpeaking: boolean;
  readonly notice: string | null;
  readonly subtitles: AuraV2LiveSubtitleView;
  readonly silenceDurationMs: number;
  readonly startLive: () => void;
  readonly pauseLive: () => void;
  readonly reconnectLive: () => void;
  readonly toggleMute: () => void;
  readonly interrupt: () => void;
}

export interface AuraV2LiveDefenseView {
  readonly accumulatedAnswer: string;
  readonly wordCount: number;
  readonly canFinalize: boolean;
  readonly phase: LiveDefenseTurnPhase;
  readonly statusLabel: string;
  readonly statusTone: DefenseStudentStatus["tone"];
  readonly notice: string | null;
  readonly isEvaluating: boolean;
  readonly hasPendingAnswer: boolean;
  readonly finalizeAnswer: () => void;
  readonly clearDraft: () => void;
}

function mapStageToLiveStage(stage: AuraV2Stage): AuraV2LiveNativeStage {
  if (stage === "REQUESTING_DOCUMENT" || stage === "AWAITING_DOCUMENT" || stage === "DOCUMENT_SELECTED" || stage === "DOCUMENT_ERROR" || stage === "DOCUMENT_READY_FOR_ANALYSIS") {
    return "UPLOAD";
  }
  if (stage === "ANALYZING_DOCUMENT") return "ANALYZING";
  if (stage === "DOCUMENT_SUMMARY") return "SUMMARY";
  if (stage === "AWAITING_READY_CONFIRM") return "CONFIRMATION";
  if (stage === "DEFENSE_EVALUATING_TURN") return "DEFENSE_EVALUATING";
  if (stage === "DEFENSE_COMPLETED") return "DEFENSE_COMPLETED";
  if (
    stage === "PREPARING_DEFENSE" ||
    stage === "DEFENSE_ACTIVE" ||
    stage === "DEFENSE_READY_TO_LISTEN" ||
    stage === "DEFENSE_REQUESTING_PERMISSION" ||
    stage === "DEFENSE_LISTENING" ||
    stage === "DEFENSE_PROCESSING_AUDIO" ||
    stage === "DEFENSE_ANSWER_CAPTURED" ||
    stage === "DEFENSE_ERROR"
  ) {
    return "DEFENSE_QUESTION";
  }
  return "WELCOME";
}

export function useAuraV2Experience() {
  const [snapshot, dispatch] = useReducer(transitionAuraV2State, undefined, createInitialAuraV2Snapshot);
  const [isConfirmVoiceActive, setIsConfirmVoiceActive] = useState(false);
  const [liveBackendStatus, setLiveBackendStatus] = useState<AuraV2LiveBackendStatus | null>(null);
  const [liveStatusError, setLiveStatusError] = useState(false);
  const [liveNotice, setLiveNotice] = useState<string | null>(null);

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
  const isSummarySpeakingRef = useRef(snapshot.isSummarySpeaking);
  isSummarySpeakingRef.current = snapshot.isSummarySpeaking;
  const confirmVoiceActiveRef = useRef(false);
  const confirmPromptRunIdRef = useRef(0);
  const liveBackendStatusRef = useRef<AuraV2LiveBackendStatus | null>(null);
  liveBackendStatusRef.current = liveBackendStatus;
  const activeLiveStageRef = useRef<AuraV2LiveNativeStage | null>(null);
  const pendingLiveQuestionResolveRef = useRef<((outcome: string) => void) | null>(null);
  const defenseSessionIdRef = useRef<string | null>(null);
  const hasActiveDefenseQuestionRef = useRef(false);
  const liveDefenseTurnRef = useRef<{ handleUserUtterance: (text: string) => void }>({
    handleUserUtterance: () => {},
  });

  const voice = useAuraV2VoicePlayback();
  const { playScript, playSessionSpeech, playClosingSpeech, stopSpeech, markAudioUnavailable, toggleMute } = voice;
  const playReadyPromptRef = useRef<(doc: FdcDocumentResult | null) => Promise<void>>(async () => {});
  const confirmRef = useRef<ReturnType<typeof useAuraV2Confirmation> | null>(null);
  const startDefenseRef = useRef<(docId: string) => Promise<void>>(async () => {});
  const completedDocIdRef = useRef<string | null>(null);
  const metadataStatusRef = useRef<string>("idle");
  const analysisResultRef = useRef<FdcDocumentResult | null>(null);

  const resolvePendingLiveQuestion = useCallback((outcome: string) => {
    const fn = pendingLiveQuestionResolveRef.current;
    if (fn) {
      pendingLiveQuestionResolveRef.current = null;
      fn(outcome);
    }
  }, []);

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

  const handleLiveUserIntent = useCallback(
    (intent: AuraV2LiveUserIntent) => {
      if (!mountedRef.current) return;
      // La máquina de estados conserva toda la autoridad: solo transiciona en etapas permitidas.
      if (stageRef.current !== "AWAITING_READY_CONFIRM") return;
      if (intent === "CONFIRM_READY") {
        settleConfirmation("CONFIRM_READY");
      } else if (intent === "REQUEST_MORE_TIME") {
        settleConfirmation("REQUEST_MORE_TIME");
      }
    },
    [settleConfirmation],
  );

  const liveController = useAuraV2LiveController({
    externalTelemetryRef: voice.telemetryRef,
    maxReconnects: 2,
    idlePauseMs: 45_000,
    onReady: () => {
      if (!mountedRef.current) return;
      setLiveNotice(null);
      if (stageRef.current === "WELCOME_PREPARING_SPEECH" || stageRef.current === "WELCOME_AUTOPLAY_BLOCKED") {
        dispatch({ type: "SPEECH_STARTED" });
      }
    },
    onSpeakingChange: (speaking) => {
      if (!mountedRef.current) return;
      const st = stageRef.current;
      if (st === "WELCOME_PREPARING_SPEECH" && speaking) {
        dispatch({ type: "SPEECH_STARTED" });
      } else if (st === "DOCUMENT_SUMMARY") {
        dispatch({ type: speaking ? "SUMMARY_SPEECH_STARTED" : "SUMMARY_SPEECH_ENDED" });
      } else if (st === "AWAITING_READY_CONFIRM") {
        dispatch({ type: speaking ? "CONFIRM_SPEECH_STARTED" : "CONFIRM_SPEECH_ENDED" });
      } else if ((st === "DEFENSE_ACTIVE" || st === "DEFENSE_READY_TO_LISTEN") && speaking) {
        dispatch({ type: "DEFENSE_QUESTION_SPEECH_STARTED" });
      }
    },
    onTurnComplete: () => {
      if (!mountedRef.current) return;
      const st = stageRef.current;
      if (st === "WELCOME_SPEAKING") {
        dispatch({ type: "SPEECH_ENDED" });
      } else if (st === "REQUESTING_DOCUMENT") {
        dispatch({ type: "DOCUMENT_PROMPT_ENDED" });
      } else if (
        st === "DOCUMENT_SUMMARY" &&
        activeLiveStageRef.current === "SUMMARY" &&
        metadataStatusRef.current === "ready" &&
        analysisResultRef.current
      ) {
        dispatch({ type: "ENTER_READY_CONFIRM" });
        stageRef.current = "AWAITING_READY_CONFIRM";
        activeLiveStageRef.current = "CONFIRMATION";
        liveControllerRef.current?.updateStage({
          stage: "CONFIRMATION",
          documentId: completedDocIdRef.current ?? analysisResultRef.current.documentId,
          triggerPrompt: true,
        });
      }
      if (activeLiveStageRef.current !== "DEFENSE_EVALUATING") {
        resolvePendingLiveQuestion("tts");
      }
    },
    onInterrupted: () => {
      if (!mountedRef.current) return;
      if (activeLiveStageRef.current !== "DEFENSE_EVALUATING") {
        resolvePendingLiveQuestion("tts");
      }
    },
    onUserIntent: handleLiveUserIntent,
    onUserUtteranceFinalized: (text) => {
      if (!mountedRef.current || !hasActiveDefenseQuestionRef.current) return;
      const st = stageRef.current;
      if (
        st === "DEFENSE_ACTIVE" ||
        st === "DEFENSE_READY_TO_LISTEN" ||
        st === "DEFENSE_ANSWER_CAPTURED"
      ) {
        liveDefenseTurnRef.current.handleUserUtterance(text);
      }
    },
    onExpired: (message) => {
      if (!mountedRef.current) return;
      setLiveNotice(message);
      resolvePendingLiveQuestion("failed");
    },
    onFallbackToTraditional: (reason) => {
      if (!mountedRef.current) return;
      setLiveNotice(reason);
      resolvePendingLiveQuestion("failed");
      if (stageRef.current === "WELCOME_PREPARING_SPEECH" || stageRef.current === "WELCOME_SPEAKING") {
        dispatch({ type: "SPEECH_FAILED", reason });
      }
    },
  });
  const liveControllerRef = useRef(liveController);
  liveControllerRef.current = liveController;

  const isLiveActive = liveController.isActive;
  const isLiveEngaged = liveController.isEngaged;
  const isLiveControllingRef = useRef(isLiveActive);
  isLiveControllingRef.current = isLiveActive;
  const isLiveEngagedRef = useRef(isLiveEngaged);
  isLiveEngagedRef.current = isLiveEngaged;

  const confirmation = useAuraV2Confirmation({
    onListeningChange: (listening) => {
      if (!mountedRef.current || stageRef.current !== "AWAITING_READY_CONFIRM") return;
      if (isLiveEngagedRef.current) return;
      if (listening && confirmVoiceActiveRef.current) return;
      dispatch({ type: listening ? "CONFIRM_LISTENING_STARTED" : "CONFIRM_LISTENING_STOPPED" });
    },
    onIntent: (intent) => {
      if (
        !mountedRef.current ||
        stageRef.current !== "AWAITING_READY_CONFIRM" ||
        confirmVoiceActiveRef.current ||
        isLiveEngagedRef.current
      ) {
        return;
      }
      if (intent === "affirmative") settleConfirmation("CONFIRM_READY");
      else if (intent === "negative") settleConfirmation("REQUEST_MORE_TIME");
      else dispatch({ type: "CONFIRM_AMBIGUOUS" });
    },
  });
  confirmRef.current = confirmation;
  const { reset: resetConfirmation, startListening: rawStartListening, stopListening } = confirmation;

  const startConfirmListeningSafe = useCallback(() => {
    if (
      isLiveEngagedRef.current ||
      confirmVoiceActiveRef.current ||
      stageRef.current !== "AWAITING_READY_CONFIRM"
    ) {
      return;
    }
    rawStartListening();
  }, [rawStartListening]);

  const startNativeLive = useCallback(
    async (explicitStage?: AuraV2LiveNativeStage, triggerPrompt = true) => {
      const cfg = liveBackendStatusRef.current;
      if (!cfg?.enabled || !cfg?.nativeEnabled) return false;
      // Exclusión mutua estricta: detener Edge TTS y dictado tradicional antes de abrir Live.
      invalidateConfirmVoice();
      stopSpeech();
      stopListening("paused");
      setLiveNotice(null);
      const targetStage = explicitStage ?? mapStageToLiveStage(stageRef.current);
      activeLiveStageRef.current = targetStage;
      return liveControllerRef.current.connect({
        wsPath: cfg.wsPath,
        mode: "native",
        stage: targetStage,
        documentId: completedDocIdRef.current ?? analysisResultRef.current?.documentId ?? null,
        sessionId: defenseSessionIdRef.current,
        triggerPrompt,
        silenceDurationMs: cfg.silenceDurationMs ?? 1800,
      });
    },
    [invalidateConfirmVoice, stopListening, stopSpeech],
  );

  const playScriptOrLive = useCallback(
    async (
      scriptId: AuraV2ScriptId,
      params: Readonly<Record<string, string>> = {},
      options: {
        trackAsDocumentPrompt?: boolean;
        allowAutoplayBlocked?: boolean;
        hooks?: { onStarted?: () => void; onFinished?: (outcome: string) => void; onFailed?: () => void };
      } = {},
    ) => {
      if (isLiveEngagedRef.current) {
        if (scriptId === "DEFENSE_STARTING") {
          options.hooks?.onFinished?.("tts");
          return "tts" as const;
        }
        return "tts" as const;
      }
      return playScript(scriptId, params, options);
    },
    [playScript],
  );

  const playSessionSpeechOrLive = useCallback(
    async (
      sessionId: string,
      fallbackText: string,
      hooks?: { onStarted?: () => void; onFinished?: (outcome: string) => void; onFailed?: () => void },
    ) => {
      if (isLiveEngagedRef.current) {
        activeLiveStageRef.current = "DEFENSE_QUESTION";
        const sent = liveControllerRef.current.updateStage({
          stage: "DEFENSE_QUESTION",
          sessionId,
          triggerPrompt: true,
        });
        if (sent) {
          hooks?.onStarted?.();
          const outcome = await new Promise<string>((resolve) => {
            pendingLiveQuestionResolveRef.current = resolve;
          });
          hooks?.onFinished?.(outcome);
          return outcome;
        }
      }
      return playSessionSpeech(sessionId, fallbackText, hooks);
    },
    [playSessionSpeech],
  );

  const playClosingSpeechOrLive = useCallback(
    async (
      sessionId: string,
      fallbackText: string,
      hooks?: { onStarted?: () => void; onFinished?: (outcome: string) => void; onFailed?: () => void },
    ) => {
      if (isLiveEngagedRef.current) {
        activeLiveStageRef.current = "DEFENSE_COMPLETED";
        const sent = liveControllerRef.current.updateStage({
          stage: "DEFENSE_COMPLETED",
          sessionId,
          triggerPrompt: true,
        });
        if (sent) {
          hooks?.onStarted?.();
          const outcome = await new Promise<string>((resolve) => {
            pendingLiveQuestionResolveRef.current = resolve;
          });
          hooks?.onFinished?.(outcome);
          return outcome;
        }
      }
      return playClosingSpeech(sessionId, fallbackText, hooks);
    },
    [playClosingSpeech],
  );

  const playContextScript = useCallback(
    async (
      scriptId: AuraV2ScriptId,
      params: Readonly<Record<string, string>> = {},
      isSummary = false,
      readyDoc: FdcDocumentResult | null = null,
    ) => {
      if (isLiveEngagedRef.current) {
        if (scriptId === "REQUEST_FDC_125") {
          activeLiveStageRef.current = "UPLOAD";
          liveControllerRef.current.updateStage({ stage: "UPLOAD", triggerPrompt: true });
          return;
        }
        if (scriptId === "ANALYSIS_STARTED") {
          activeLiveStageRef.current = "ANALYZING";
          liveControllerRef.current.updateStage({ stage: "ANALYZING", triggerPrompt: true });
          return;
        }
        if (isSummary) {
          const docId = readyDoc?.documentId ?? completedDocIdRef.current ?? analysisResultRef.current?.documentId ?? null;
          if (docId) {
            activeLiveStageRef.current = "SUMMARY";
            liveControllerRef.current.updateStage({
              stage: "SUMMARY",
              documentId: docId,
              triggerPrompt: true,
            });
            return;
          }
        }
      }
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
    const cfg = liveBackendStatusRef.current;
    if (cfg?.enabled && cfg?.nativeEnabled) {
      dispatch({ type: "REQUEST_WELCOME_SPEECH" });
      const ok = await startNativeLive("WELCOME", true);
      if (!ok && mountedRef.current) {
        setLiveNotice(
          (prev) =>
            prev ??
            "No fue posible iniciar AURA Live. Revisa el permiso de micrófono o pulsa «Reintentar AURA Live».",
        );
        dispatch({ type: "AUTOPLAY_BLOCKED" });
      }
      return;
    }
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
  }, [playScript, markAudioUnavailable, startNativeLive]);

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

  metadataStatusRef.current = analysis.metadataStatus;
  analysisResultRef.current = analysis.analysisResult;
  completedDocIdRef.current = analysis.completedDocId;

  const defenseFlow = useAuraV2DefenseFlow({
    stageRef,
    isCompletedStage: snapshot.stage === "DEFENSE_COMPLETED",
    isSummarySpeakingRef,
    telemetryRef: voice.telemetryRef,
    dispatch,
    playScript: playScriptOrLive,
    playSessionSpeech: playSessionSpeechOrLive,
    playClosingSpeech: playClosingSpeechOrLive,
    stopSpeech,
  });
  defenseSessionIdRef.current = defenseFlow.defenseSession?.sessionId ?? null;
  hasActiveDefenseQuestionRef.current = Boolean(defenseFlow.defenseSession?.activeQuestion);
  startDefenseRef.current = defenseFlow.startDefense;
  const { resetDefenseFlow, confirmExternalTurn } = defenseFlow;

  const liveDefenseTurn = useAuraV2LiveDefenseTurn({
    session: defenseFlow.defenseSession,
    isCompletedStage: snapshot.stage === "DEFENSE_COMPLETED",
    onBeforeSubmit: (sessionId) => {
      if (!isLiveEngagedRef.current) return;
      liveControllerRef.current.interrupt();
      activeLiveStageRef.current = "DEFENSE_EVALUATING";
      liveControllerRef.current.updateStage({
        stage: "DEFENSE_EVALUATING",
        sessionId,
        triggerPrompt: true,
      });
    },
    onSubmitted: () => dispatch({ type: "DEFENSE_TURN_SUBMITTED" }),
    onFailed: () => dispatch({ type: "DEFENSE_TURN_FAILED", returnToReady: true }),
    onConfirmed: (next) => confirmExternalTurn(next),
    onSessionLost: (reason) => dispatch({ type: "DEFENSE_SESSION_FAILED", reason }),
  });
  liveDefenseTurnRef.current = liveDefenseTurn;

  playReadyPromptRef.current = async (doc: FdcDocumentResult | null) => {
    if (isLiveEngagedRef.current) {
      activeLiveStageRef.current = "CONFIRMATION";
      liveControllerRef.current.updateStage({
        stage: "CONFIRMATION",
        documentId: doc?.documentId ?? completedDocIdRef.current ?? null,
        triggerPrompt: true,
      });
      return;
    }
    const runId = ++confirmPromptRunIdRef.current;
    confirmVoiceActiveRef.current = true;
    setIsConfirmVoiceActive(true);
    stopListening("idle");
    const req = buildReadyConfirmationSpeechRequest(doc);
    let outcome = "failed";
    try {
      outcome = await playScript(req.scriptId, req.params, {
        hooks: { onStarted: () => { if (confirmPromptRunIdRef.current === runId) dispatch({ type: "CONFIRM_SPEECH_STARTED" }); } },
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
      void (async () => {
        try {
          const liveStatus = await fetchAuraV2LiveStatus();
          if (!mountedRef.current) return;
          setLiveBackendStatus(liveStatus);
          setLiveStatusError(false);
          liveBackendStatusRef.current = liveStatus;
          if (liveStatus.enabled && liveStatus.nativeEnabled) {
            // El micrófono requiere gesto explícito del usuario: evitar Edge TTS innecesario.
            dispatch({ type: "AUTOPLAY_BLOCKED" });
            return;
          }
        } catch {
          if (!mountedRef.current) return;
          if (typeof window !== "undefined" && Boolean(window.location?.host)) {
            setLiveStatusError(true);
            setLiveNotice(
              "No fue posible verificar AURA Live; usando voz tradicional de respaldo.",
            );
          }
        }
        if (mountedRef.current) {
          void playWelcome();
        }
      })();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      mountedRef.current = false;
      didAutoAttemptRef.current = false;
      confirmPromptRunIdRef.current += 1;
      confirmVoiceActiveRef.current = false;
      resolvePendingLiveQuestion("cancelled");
    };
  }, [playWelcome, resolvePendingLiveQuestion]);

  const resetStageResources = useCallback(() => {
    invalidateConfirmVoice();
    resolvePendingLiveQuestion("cancelled");
    stopSpeech();
    resetConfirmation();
    resetDefenseFlow();
    resetAnalysis();
  }, [invalidateConfirmVoice, resetAnalysis, resetConfirmation, resetDefenseFlow, resolvePendingLiveQuestion, stopSpeech]);

  const handleClearFile = useCallback(() => {
    resetStageResources();
    clearSelectedDocument();
    dispatch({ type: "CLEAR_DOCUMENT" });
    if (isLiveControllingRef.current) {
      activeLiveStageRef.current = "UPLOAD";
      liveControllerRef.current.updateStage({ stage: "UPLOAD", triggerPrompt: false });
    }
  }, [clearSelectedDocument, resetStageResources]);

  const handleBackToWelcome = useCallback(() => {
    resetStageResources();
    dispatch({ type: "BACK_TO_WELCOME" });
    if (isLiveControllingRef.current) {
      activeLiveStageRef.current = "WELCOME";
      liveControllerRef.current.updateStage({ stage: "WELCOME", triggerPrompt: false });
    }
  }, [resetStageResources]);

  const readySpeechParams = useMemo(
    () => buildReadyConfirmationSpeechRequest(analysis.analysisResult).params,
    [analysis.analysisResult],
  );

  const liveFallbackActive =
    liveStatusError ||
    liveController.status === "error" ||
    liveController.status === "expired" ||
    liveController.status === "paused";

  const liveMode: AuraV2NativeLiveModeView = {
    available: Boolean(liveBackendStatus?.enabled && liveBackendStatus?.nativeEnabled),
    active: isLiveActive,
    connecting: liveController.isConnecting,
    fallbackActive: liveFallbackActive,
    voiceName: liveController.connectedVoice || liveBackendStatus?.voice || "Fola",
    status: liveController.status,
    isMuted: liveController.isMuted,
    isAuraSpeaking: liveController.isAuraSpeaking,
    isUserSpeaking: liveController.isUserSpeaking,
    notice: liveNotice ?? liveController.errorMessage,
    subtitles: liveController.stageSubtitles,
    silenceDurationMs: liveBackendStatus?.silenceDurationMs ?? 1800,
    startLive: () => void startNativeLive(),
    pauseLive: () => {
      liveControllerRef.current.pause();
      resolvePendingLiveQuestion("cancelled");
    },
    reconnectLive: () => {
      invalidateConfirmVoice();
      stopSpeech();
      stopListening("paused");
      setLiveNotice(null);
      setLiveStatusError(false);
      void startNativeLive(mapStageToLiveStage(stageRef.current), true);
    },
    toggleMute: liveController.toggleMute,
    interrupt: liveController.interrupt,
  };

  const oralCaptureWithMutualExclusion = {
    ...defenseFlow.oralCapture,
    startCapture: async () => {
      // Exclusión mutua estricta de micrófono al grabar respuesta formal para evaluación.
      if (isLiveEngagedRef.current) {
        liveControllerRef.current.pause();
        resolvePendingLiveQuestion("cancelled");
      }
      await defenseFlow.oralCapture.startCapture();
    },
  };

  const studentDefenseStatus = resolveDefenseStudentStatus({
    stage: snapshot.stage,
    session: defenseFlow.defenseSession,
    livePhase: liveDefenseTurn.phase,
    isAuraSpeaking: isLiveActive && liveController.isAuraSpeaking,
    isUserSpeaking: isLiveActive && liveController.isUserSpeaking,
  });

  const liveDefense: AuraV2LiveDefenseView = {
    accumulatedAnswer: liveDefenseTurn.accumulatedAnswer,
    wordCount: liveDefenseTurn.wordCount,
    canFinalize: liveDefenseTurn.canFinalize,
    phase: liveDefenseTurn.phase,
    statusLabel: studentDefenseStatus.label,
    statusTone: studentDefenseStatus.tone,
    notice: liveDefenseTurn.notice,
    isEvaluating: liveDefenseTurn.isEvaluating,
    hasPendingAnswer: liveDefenseTurn.hasPendingAnswer,
    finalizeAnswer: liveDefenseTurn.finalizeAnswer,
    clearDraft: liveDefenseTurn.clearDraft,
  };

  return {
    ...snapshot,
    isMuted: isLiveActive ? liveController.isMuted : voice.isMuted,
    isSpeakingDocumentPrompt: voice.isSpeakingDocumentPrompt,
    isConfirmVoiceActive,
    voiceStatus: voice.voiceStatus,
    telemetryRef: voice.telemetryRef,
    liveMode,
    liveDefense,
    liveLabEnabled: Boolean(liveBackendStatus?.enabled),
    selectedDocument,
    progress: analysis.progress,
    analysisResult: analysis.analysisResult,
    completedDocId: analysis.completedDocId,
    metadataStatus: analysis.metadataStatus,
    defenseSession: defenseFlow.defenseSession,
    defenseResults: defenseFlow.defenseResults,
    isDefenseVoiceBusy: defenseFlow.isDefenseVoiceBusy || (isLiveActive && liveController.isAuraSpeaking),
    defenseAudioIssue: defenseFlow.defenseAudioIssue,
    oralCapture: oralCaptureWithMutualExclusion,
    readySpeechParams,
    confirmMicStatus: confirmation.micStatus,
    confirmMicSupported: confirmation.isSupported,
    confirmInterimTranscript: confirmation.interimTranscript,
    handleToggleMute: isLiveActive ? liveController.toggleMute : toggleMute,
    handleReplay: () => {
      if (isLiveEngagedRef.current) {
        if (liveDefenseTurn.isEvaluating) return;
        const liveStage = mapStageToLiveStage(snapshot.stage);
        liveControllerRef.current.updateStage({
          stage: liveStage,
          documentId: completedDocIdRef.current ?? analysisResultRef.current?.documentId ?? null,
          sessionId: defenseSessionIdRef.current,
          triggerPrompt: true,
        });
        return;
      }
      const st = snapshot.stage;
      if (
        st === "ANALYZING_DOCUMENT" || st === "PREPARING_DEFENSE" || st === "DEFENSE_ERROR" ||
        st === "DEFENSE_REQUESTING_PERMISSION" || st === "DEFENSE_LISTENING" || st === "DEFENSE_PROCESSING_AUDIO" ||
        st === "DEFENSE_EVALUATING_TURN"
      ) return;
      if (st === "DEFENSE_COMPLETED") {
        if (defenseFlow.defenseResults.status === "ready" && !defenseFlow.defenseResults.isSpeakingClosing) {
          defenseFlow.defenseResults.replayClosingSpeech();
        }
      } else if (st === "DEFENSE_ACTIVE" || st === "DEFENSE_READY_TO_LISTEN" || st === "DEFENSE_ANSWER_CAPTURED") {
        defenseFlow.replayDefenseQuestion();
      } else if (st === "AWAITING_READY_CONFIRM") void playReadyPromptRef.current(analysis.analysisResult);
      else if (st === "DOCUMENT_SUMMARY") {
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
      resetDefenseFlow();
      dispatch({ type: "CONTINUE" });
      const cfg = liveBackendStatusRef.current;
      if (cfg?.enabled && cfg?.nativeEnabled && !isLiveEngagedRef.current && liveControllerRef.current.status === "idle") {
        void startNativeLive("UPLOAD", true);
        return;
      }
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
    handleCancelDefense: defenseFlow.cancelDefense,
    handleRetryDefense: () =>
      defenseFlow.retryDefense(completedDocIdRef.current ?? analysisResultRef.current?.documentId ?? null),
    handleReplayDefenseQuestion: () => {
      if (isLiveEngagedRef.current) {
        if (liveDefenseTurn.isEvaluating || !defenseSessionIdRef.current) return;
        activeLiveStageRef.current = "DEFENSE_QUESTION";
        liveControllerRef.current.updateStage({
          stage: "DEFENSE_QUESTION",
          sessionId: defenseSessionIdRef.current,
          triggerPrompt: true,
        });
        return;
      }
      defenseFlow.replayDefenseQuestion();
    },
    handleContinueReadingDefense: defenseFlow.continueReadingDefense,
    handleBackToWelcome,
  };
}
