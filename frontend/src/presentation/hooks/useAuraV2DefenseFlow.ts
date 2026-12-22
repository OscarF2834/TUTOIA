import { useCallback, useRef } from "react";
import type { Dispatch, MutableRefObject } from "react";
import type {
  AuraV2AudioTelemetry,
  AuraV2ScriptId,
  AuraV2Stage,
} from "@/domain/models/auraV2";
import type { AuraV2MachineEvent } from "@/domain/states/auraV2StateMachine";
import { useAuraV2DefenseSession } from "@/presentation/hooks/useAuraV2DefenseSession";
import { useAuraV2Transcription } from "@/presentation/hooks/useAuraV2Transcription";
import { useAuraV2OralCapture } from "@/presentation/hooks/useAuraV2OralCapture";
import type { PlayScriptHooks } from "@/presentation/hooks/useAuraV2VoicePlayback";

export interface UseAuraV2DefenseFlowDeps {
  readonly stageRef: MutableRefObject<AuraV2Stage>;
  readonly isSummarySpeakingRef: MutableRefObject<boolean>;
  readonly telemetryRef: MutableRefObject<AuraV2AudioTelemetry>;
  readonly dispatch: Dispatch<AuraV2MachineEvent>;
  readonly playScript: (
    scriptId: AuraV2ScriptId,
    params?: Readonly<Record<string, string>>,
    options?: { trackAsDocumentPrompt?: boolean; allowAutoplayBlocked?: boolean; hooks?: PlayScriptHooks },
  ) => Promise<string>;
  readonly playSessionSpeech: (
    sessionId: string,
    fallbackText: string,
    hooks?: PlayScriptHooks,
  ) => Promise<string>;
  readonly stopSpeech: () => void;
}

export function useAuraV2DefenseFlow(deps: UseAuraV2DefenseFlowDeps) {
  const hasCapturedRef = useRef(false);

  const defense = useAuraV2DefenseSession({
    playScript: deps.playScript,
    playSessionSpeech: deps.playSessionSpeech,
    stopSpeech: deps.stopSpeech,
    onIntroStarted: () => deps.dispatch({ type: "DEFENSE_INTRO_STARTED" }),
    onIntroEnded: () => deps.dispatch({ type: "DEFENSE_INTRO_ENDED" }),
    onSessionReady: () => deps.dispatch({ type: "DEFENSE_SESSION_READY" }),
    onSessionFailed: (reason) => deps.dispatch({ type: "DEFENSE_SESSION_FAILED", reason }),
    onQuestionSpeechStarted: () => deps.dispatch({ type: "DEFENSE_QUESTION_SPEECH_STARTED" }),
    onQuestionSpeechEnded: () =>
      deps.dispatch({
        type: "DEFENSE_QUESTION_SPEECH_ENDED",
        hasCapturedAnswer: hasCapturedRef.current,
      }),
    onQuestionAudioUnavailable: (reason) =>
      deps.dispatch({ type: "DEFENSE_QUESTION_AUDIO_UNAVAILABLE", reason }),
  });

  const oralCapture = useAuraV2OralCapture({
    isAuraSpeaking: () =>
      deps.isSummarySpeakingRef.current ||
      defense.isVoiceBusy ||
      deps.stageRef.current === "PREPARING_DEFENSE",
    canCaptureStage: () =>
      deps.stageRef.current === "DEFENSE_READY_TO_LISTEN" ||
      deps.stageRef.current === "DEFENSE_ANSWER_CAPTURED" ||
      deps.stageRef.current === "DEFENSE_REQUESTING_PERMISSION",
    onTelemetry: (frame) => {
      deps.telemetryRef.current = frame;
    },
    onRequestingPermission: () => deps.dispatch({ type: "DEFENSE_CAPTURE_REQUESTING" }),
    onStarted: () => deps.dispatch({ type: "DEFENSE_CAPTURE_STARTED" }),
    onProcessing: () => deps.dispatch({ type: "DEFENSE_CAPTURE_PROCESSING" }),
    onCaptured: () => deps.dispatch({ type: "DEFENSE_CAPTURE_COMPLETED" }),
    onCancelled: () => deps.dispatch({ type: "DEFENSE_CAPTURE_CANCELLED" }),
    onError: (reason) => deps.dispatch({ type: "DEFENSE_CAPTURE_FAILED", reason }),
  });

  hasCapturedRef.current = oralCapture.capturedClip !== null;
  const transcription = useAuraV2Transcription(defense.defenseSession, oralCapture.capturedClip);

  const { resetCapture, cancelActiveCapture } = oralCapture;
  const { resetDefense, cancelDefense, replayActiveQuestion, clearAudioIssue, startDefense } = defense;

  const resetDefenseFlow = useCallback(() => {
    resetCapture();
    resetDefense();
  }, [resetCapture, resetDefense]);

  const replayDefenseQuestion = useCallback(() => {
    cancelActiveCapture();
    replayActiveQuestion();
  }, [cancelActiveCapture, replayActiveQuestion]);

  const continueReadingDefense = useCallback(() => {
    clearAudioIssue();
    deps.dispatch({
      type: "DEFENSE_CONTINUE_READING",
      hasCapturedAnswer: hasCapturedRef.current,
    });
  }, [clearAudioIssue, deps]);

  const retryDefense = useCallback(
    (docId: string | null) => {
      if (!docId) return;
      deps.dispatch({ type: "DEFENSE_RETRY" });
      void startDefense(docId);
    },
    [deps, startDefense],
  );

  return {
    defenseSession: defense.defenseSession,
    isDefenseVoiceBusy: defense.isVoiceBusy,
    defenseAudioIssue: defense.audioIssue,
    oralCapture: { ...oralCapture, transcription },
    startDefense,
    cancelDefense,
    resetDefenseFlow,
    replayDefenseQuestion,
    continueReadingDefense,
    retryDefense,
  };
}
