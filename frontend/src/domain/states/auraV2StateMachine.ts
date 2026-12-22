import type { AuraV2Stage, AuraV2VisualState } from "@/domain/models/auraV2";

export type AuraV2MachineEvent =
  | { readonly type: "REQUEST_WELCOME_SPEECH" }
  | { readonly type: "SPEECH_STARTED" }
  | { readonly type: "AUTOPLAY_BLOCKED" }
  | { readonly type: "SPEECH_ENDED" }
  | { readonly type: "SPEECH_FAILED"; readonly reason: string }
  | { readonly type: "SKIP_SPEECH" }
  | { readonly type: "REPLAY_WELCOME" }
  | { readonly type: "CONTINUE" }
  | { readonly type: "DOCUMENT_PROMPT_STARTED" }
  | { readonly type: "DOCUMENT_PROMPT_ENDED" }
  | { readonly type: "DOCUMENT_PROMPT_FAILED"; readonly reason: string }
  | { readonly type: "SELECT_DOCUMENT_VALID" }
  | { readonly type: "SELECT_DOCUMENT_INVALID"; readonly reason: string }
  | { readonly type: "CLEAR_DOCUMENT" }
  | { readonly type: "START_ANALYSIS" }
  | { readonly type: "CANCEL_ANALYSIS" }
  | { readonly type: "ANALYSIS_SUCCEEDED" }
  | { readonly type: "ANALYSIS_FAILED"; readonly reason: string }
  | { readonly type: "SUMMARY_SPEECH_STARTED" }
  | { readonly type: "SUMMARY_SPEECH_ENDED" }
  | { readonly type: "ENTER_READY_CONFIRM" }
  | { readonly type: "CONFIRM_SPEECH_STARTED" }
  | { readonly type: "CONFIRM_SPEECH_ENDED" }
  | { readonly type: "CONFIRM_LISTENING_STARTED" }
  | { readonly type: "CONFIRM_LISTENING_STOPPED" }
  | { readonly type: "CONFIRM_READY" }
  | { readonly type: "REQUEST_MORE_TIME" }
  | { readonly type: "CONFIRM_AMBIGUOUS" }
  | { readonly type: "DEFENSE_INTRO_STARTED" }
  | { readonly type: "DEFENSE_INTRO_ENDED" }
  | { readonly type: "DEFENSE_SESSION_READY" }
  | { readonly type: "DEFENSE_SESSION_FAILED"; readonly reason: string }
  | { readonly type: "DEFENSE_RETRY" }
  | { readonly type: "DEFENSE_QUESTION_SPEECH_STARTED" }
  | { readonly type: "DEFENSE_QUESTION_SPEECH_ENDED"; readonly hasCapturedAnswer?: boolean }
  | { readonly type: "DEFENSE_QUESTION_AUDIO_UNAVAILABLE"; readonly reason: string }
  | { readonly type: "DEFENSE_CONTINUE_READING"; readonly hasCapturedAnswer?: boolean }
  | { readonly type: "DEFENSE_CAPTURE_REQUESTING" }
  | { readonly type: "DEFENSE_CAPTURE_STARTED" }
  | { readonly type: "DEFENSE_CAPTURE_PROCESSING" }
  | { readonly type: "DEFENSE_CAPTURE_COMPLETED" }
  | { readonly type: "DEFENSE_CAPTURE_CANCELLED" }
  | { readonly type: "DEFENSE_CAPTURE_FAILED"; readonly reason: string }
  | { readonly type: "BACK_TO_WELCOME" };

export interface AuraV2MachineSnapshot {
  readonly stage: AuraV2Stage;
  readonly visualState: AuraV2VisualState;
  readonly hasStartedExperience: boolean;
  readonly canContinue: boolean;
  readonly autoplayBlocked: boolean;
  readonly isDocumentStage: boolean;
  readonly isSummarySpeaking: boolean;
  readonly isConfirmListening: boolean;
  readonly lastNotice: string | null;
}

const DOCUMENT_STAGES: ReadonlySet<AuraV2Stage> = new Set([
  "REQUESTING_DOCUMENT",
  "AWAITING_DOCUMENT",
  "DOCUMENT_SELECTED",
  "DOCUMENT_ERROR",
  "DOCUMENT_READY_FOR_ANALYSIS",
  "ANALYZING_DOCUMENT",
  "DOCUMENT_SUMMARY",
  "AWAITING_READY_CONFIRM",
  "PREPARING_DEFENSE",
  "DEFENSE_ACTIVE",
  "DEFENSE_READY_TO_LISTEN",
  "DEFENSE_REQUESTING_PERMISSION",
  "DEFENSE_LISTENING",
  "DEFENSE_PROCESSING_AUDIO",
  "DEFENSE_ANSWER_CAPTURED",
  "DEFENSE_ERROR",
]);

export function deriveVisualStateForStage(
  stage: AuraV2Stage,
  isSummarySpeaking = false,
  isConfirmListening = false,
): AuraV2VisualState {
  switch (stage) {
    case "WELCOME_PREPARING_SPEECH":
    case "ANALYZING_DOCUMENT":
    case "DEFENSE_REQUESTING_PERMISSION":
    case "DEFENSE_PROCESSING_AUDIO":
      return "analizando";
    case "WELCOME_SPEAKING":
    case "REQUESTING_DOCUMENT":
      return "hablando";
    case "DOCUMENT_SUMMARY":
    case "DEFENSE_ACTIVE":
      return isSummarySpeaking ? "hablando" : "bienvenida";
    case "AWAITING_READY_CONFIRM":
      if (isSummarySpeaking) return "hablando";
      return isConfirmListening ? "escuchando" : "bienvenida";
    case "DEFENSE_LISTENING":
      return "escuchando";
    case "PREPARING_DEFENSE":
      return isSummarySpeaking ? "hablando" : "analizando";
    case "DEFENSE_READY_TO_LISTEN":
    case "DEFENSE_ANSWER_CAPTURED":
    case "DEFENSE_ERROR":
      return "bienvenida";
    default:
      return "bienvenida";
  }
}

function buildSnapshot(
  stage: AuraV2Stage,
  hasStartedExperience: boolean,
  autoplayBlocked: boolean,
  lastNotice: string | null,
  isSummarySpeaking = false,
  isConfirmListening = false,
): AuraV2MachineSnapshot {
  const isDocumentStage = DOCUMENT_STAGES.has(stage);
  return {
    stage,
    visualState: deriveVisualStateForStage(stage, isSummarySpeaking, isConfirmListening),
    hasStartedExperience,
    canContinue: hasStartedExperience && !isDocumentStage,
    autoplayBlocked,
    isDocumentStage,
    isSummarySpeaking,
    isConfirmListening,
    lastNotice,
  };
}

export function createInitialAuraV2Snapshot(): AuraV2MachineSnapshot {
  return buildSnapshot("WELCOME_IDLE", false, false, null);
}

export function transitionAuraV2State(
  current: AuraV2MachineSnapshot,
  event: AuraV2MachineEvent,
): AuraV2MachineSnapshot {
  if (event.type === "CONTINUE") {
    if (!current.hasStartedExperience && current.stage === "WELCOME_IDLE") return current;
    return buildSnapshot("REQUESTING_DOCUMENT", true, false, null);
  }
  if (event.type === "BACK_TO_WELCOME" && DOCUMENT_STAGES.has(current.stage)) {
    return buildSnapshot("WELCOME_READY", true, false, null);
  }
  if (DOCUMENT_STAGES.has(current.stage)) {
    return transitionDocumentStage(current, event);
  }
  return transitionWelcomeStage(current, event);
}

function transitionWelcomeStage(
  current: AuraV2MachineSnapshot,
  event: AuraV2MachineEvent,
): AuraV2MachineSnapshot {
  switch (current.stage) {
    case "WELCOME_IDLE":
      if (event.type === "REQUEST_WELCOME_SPEECH") {
        return buildSnapshot("WELCOME_PREPARING_SPEECH", true, false, null);
      }
      if (event.type === "AUTOPLAY_BLOCKED") {
        return buildSnapshot("WELCOME_AUTOPLAY_BLOCKED", true, true, null);
      }
      return current;
    case "WELCOME_PREPARING_SPEECH":
      if (event.type === "SPEECH_STARTED") return buildSnapshot("WELCOME_SPEAKING", true, false, null);
      if (event.type === "AUTOPLAY_BLOCKED") return buildSnapshot("WELCOME_AUTOPLAY_BLOCKED", true, true, null);
      if (event.type === "SPEECH_FAILED") return buildSnapshot("WELCOME_READY", true, false, event.reason);
      if (event.type === "SPEECH_ENDED" || event.type === "SKIP_SPEECH") {
        return buildSnapshot("WELCOME_READY", true, false, null);
      }
      return current;
    case "WELCOME_AUTOPLAY_BLOCKED":
      if (event.type === "REQUEST_WELCOME_SPEECH" || event.type === "REPLAY_WELCOME") {
        return buildSnapshot("WELCOME_PREPARING_SPEECH", true, false, null);
      }
      if (event.type === "SPEECH_STARTED") return buildSnapshot("WELCOME_SPEAKING", true, false, null);
      if (event.type === "SKIP_SPEECH") return buildSnapshot("WELCOME_READY", true, false, null);
      return current;
    case "WELCOME_SPEAKING":
      if (event.type === "SPEECH_ENDED" || event.type === "SKIP_SPEECH") {
        return buildSnapshot("WELCOME_READY", true, false, null);
      }
      if (event.type === "SPEECH_FAILED") return buildSnapshot("WELCOME_READY", true, false, event.reason);
      return current;
    case "WELCOME_READY":
      if (event.type === "REPLAY_WELCOME" || event.type === "REQUEST_WELCOME_SPEECH") {
        return buildSnapshot("WELCOME_PREPARING_SPEECH", true, false, null);
      }
      return current;
    default:
      return current;
  }
}

function transitionDocumentStage(
  current: AuraV2MachineSnapshot,
  event: AuraV2MachineEvent,
): AuraV2MachineSnapshot {
  switch (event.type) {
    case "SELECT_DOCUMENT_VALID":
      return current.stage === "ANALYZING_DOCUMENT" ? current : buildSnapshot("DOCUMENT_SELECTED", true, false, null);
    case "SELECT_DOCUMENT_INVALID":
      return current.stage === "ANALYZING_DOCUMENT" ? current : buildSnapshot("DOCUMENT_ERROR", true, false, event.reason);
    case "CLEAR_DOCUMENT":
      return current.stage === "ANALYZING_DOCUMENT" ? current : buildSnapshot("AWAITING_DOCUMENT", true, false, null);
    case "START_ANALYSIS":
      return current.stage === "DOCUMENT_SELECTED" || current.stage === "DOCUMENT_READY_FOR_ANALYSIS"
        ? buildSnapshot("ANALYZING_DOCUMENT", true, false, null)
        : current;
    case "CANCEL_ANALYSIS":
      return current.stage === "ANALYZING_DOCUMENT"
        ? buildSnapshot("DOCUMENT_SELECTED", true, false, "Análisis cancelado. Puedes reintentar o reemplazar el documento.")
        : current;
    case "ANALYSIS_SUCCEEDED":
      return current.stage === "ANALYZING_DOCUMENT" ? buildSnapshot("DOCUMENT_SUMMARY", true, false, null) : current;
    case "ANALYSIS_FAILED":
      return current.stage === "ANALYZING_DOCUMENT" ? buildSnapshot("DOCUMENT_ERROR", true, false, event.reason) : current;
    case "SUMMARY_SPEECH_STARTED":
      return current.stage === "DOCUMENT_SUMMARY" ? buildSnapshot("DOCUMENT_SUMMARY", true, false, current.lastNotice, true) : current;
    case "SUMMARY_SPEECH_ENDED":
      return current.stage === "DOCUMENT_SUMMARY" ? buildSnapshot("DOCUMENT_SUMMARY", true, false, current.lastNotice, false) : current;
    case "ENTER_READY_CONFIRM":
      return current.stage === "DOCUMENT_SUMMARY" ? buildSnapshot("AWAITING_READY_CONFIRM", true, false, null) : current;
    case "CONFIRM_SPEECH_STARTED":
      return current.stage === "AWAITING_READY_CONFIRM" ? buildSnapshot("AWAITING_READY_CONFIRM", true, false, current.lastNotice, true, false) : current;
    case "CONFIRM_SPEECH_ENDED":
      return current.stage === "AWAITING_READY_CONFIRM" ? buildSnapshot("AWAITING_READY_CONFIRM", true, false, current.lastNotice, false, false) : current;
    case "CONFIRM_LISTENING_STARTED":
      return current.stage === "AWAITING_READY_CONFIRM" ? buildSnapshot("AWAITING_READY_CONFIRM", true, false, current.lastNotice, false, true) : current;
    case "CONFIRM_LISTENING_STOPPED":
      return current.stage === "AWAITING_READY_CONFIRM" ? buildSnapshot("AWAITING_READY_CONFIRM", true, false, current.lastNotice, false, false) : current;
    case "CONFIRM_READY":
      return current.stage === "AWAITING_READY_CONFIRM" ? buildSnapshot("PREPARING_DEFENSE", true, false, null) : current;
    case "DEFENSE_INTRO_STARTED":
      return current.stage === "PREPARING_DEFENSE" ? buildSnapshot("PREPARING_DEFENSE", true, false, null, true) : current;
    case "DEFENSE_INTRO_ENDED":
      return current.stage === "PREPARING_DEFENSE" ? buildSnapshot("PREPARING_DEFENSE", true, false, null, false) : current;
    case "DEFENSE_SESSION_READY":
      return current.stage === "PREPARING_DEFENSE" ? buildSnapshot("DEFENSE_ACTIVE", true, false, null, false) : current;
    case "DEFENSE_SESSION_FAILED":
      return current.stage === "PREPARING_DEFENSE" ||
        current.stage === "DEFENSE_ACTIVE" ||
        current.stage === "DEFENSE_READY_TO_LISTEN"
        ? buildSnapshot("DEFENSE_ERROR", true, false, event.reason)
        : current;
    case "DEFENSE_RETRY":
      return current.stage === "DEFENSE_ERROR" ? buildSnapshot("PREPARING_DEFENSE", true, false, null) : current;
    case "DEFENSE_QUESTION_SPEECH_STARTED":
      return current.stage === "DEFENSE_ACTIVE" ||
        current.stage === "DEFENSE_READY_TO_LISTEN" ||
        current.stage === "DEFENSE_ANSWER_CAPTURED"
        ? buildSnapshot("DEFENSE_ACTIVE", true, false, null, true)
        : current;
    case "DEFENSE_QUESTION_SPEECH_ENDED":
      return current.stage === "DEFENSE_ACTIVE" || current.stage === "DEFENSE_READY_TO_LISTEN"
        ? buildSnapshot(
            event.hasCapturedAnswer ? "DEFENSE_ANSWER_CAPTURED" : "DEFENSE_READY_TO_LISTEN",
            true,
            false,
            null,
            false,
          )
        : current;
    case "DEFENSE_QUESTION_AUDIO_UNAVAILABLE":
      return current.stage === "DEFENSE_ACTIVE" || current.stage === "DEFENSE_READY_TO_LISTEN"
        ? buildSnapshot("DEFENSE_ACTIVE", true, false, event.reason, false)
        : current;
    case "DEFENSE_CONTINUE_READING":
      return current.stage === "DEFENSE_ACTIVE"
        ? buildSnapshot(
            event.hasCapturedAnswer ? "DEFENSE_ANSWER_CAPTURED" : "DEFENSE_READY_TO_LISTEN",
            true,
            false,
            null,
            false,
          )
        : current;
    case "DEFENSE_CAPTURE_REQUESTING":
      return current.stage === "DEFENSE_READY_TO_LISTEN" || current.stage === "DEFENSE_ANSWER_CAPTURED"
        ? buildSnapshot("DEFENSE_REQUESTING_PERMISSION", true, false, null, false)
        : current;
    case "DEFENSE_CAPTURE_STARTED":
      return current.stage === "DEFENSE_REQUESTING_PERMISSION" ||
        current.stage === "DEFENSE_READY_TO_LISTEN" ||
        current.stage === "DEFENSE_ANSWER_CAPTURED"
        ? buildSnapshot("DEFENSE_LISTENING", true, false, null, false)
        : current;
    case "DEFENSE_CAPTURE_PROCESSING":
      return current.stage === "DEFENSE_LISTENING"
        ? buildSnapshot("DEFENSE_PROCESSING_AUDIO", true, false, null, false)
        : current;
    case "DEFENSE_CAPTURE_COMPLETED":
      return current.stage === "DEFENSE_LISTENING" || current.stage === "DEFENSE_PROCESSING_AUDIO"
        ? buildSnapshot("DEFENSE_ANSWER_CAPTURED", true, false, null, false)
        : current;
    case "DEFENSE_CAPTURE_CANCELLED":
      return current.stage === "DEFENSE_REQUESTING_PERMISSION" ||
        current.stage === "DEFENSE_LISTENING" ||
        current.stage === "DEFENSE_PROCESSING_AUDIO" ||
        current.stage === "DEFENSE_ANSWER_CAPTURED"
        ? buildSnapshot("DEFENSE_READY_TO_LISTEN", true, false, null, false)
        : current;
    case "DEFENSE_CAPTURE_FAILED":
      return current.stage === "DEFENSE_REQUESTING_PERMISSION" ||
        current.stage === "DEFENSE_READY_TO_LISTEN" ||
        current.stage === "DEFENSE_LISTENING" ||
        current.stage === "DEFENSE_PROCESSING_AUDIO"
        ? buildSnapshot("DEFENSE_READY_TO_LISTEN", true, false, event.reason, false)
        : current;
    case "REQUEST_MORE_TIME":
      return current.stage === "AWAITING_READY_CONFIRM"
        ? buildSnapshot("AWAITING_READY_CONFIRM", true, false, "Sin problema, tómate un momento. Cuando estés listo, pulsa «Estoy listo».")
        : current;
    case "CONFIRM_AMBIGUOUS":
      return current.stage === "AWAITING_READY_CONFIRM"
        ? buildSnapshot("AWAITING_READY_CONFIRM", true, false, "No logré confirmar tu respuesta. Puedes decir «Estoy listo» o usar los botones.")
        : current;
    case "DOCUMENT_PROMPT_STARTED":
      return current.stage === "REQUESTING_DOCUMENT" ? buildSnapshot("REQUESTING_DOCUMENT", true, false, null) : current;
    case "DOCUMENT_PROMPT_ENDED":
      return current.stage === "REQUESTING_DOCUMENT" ? buildSnapshot("AWAITING_DOCUMENT", true, false, null) : current;
    case "DOCUMENT_PROMPT_FAILED":
      return current.stage === "REQUESTING_DOCUMENT" ? buildSnapshot("AWAITING_DOCUMENT", true, false, event.reason) : current;
    default:
      return current;
  }
}
