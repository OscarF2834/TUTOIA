import {
  buildSnapshot,
  DOCUMENT_STAGES,
  type AuraV2MachineSnapshot,
} from "@/domain/states/auraV2StageSnapshot";
import { transitionDefenseStage } from "@/domain/states/auraV2DefenseTransitions";

export { deriveVisualStateForStage } from "@/domain/states/auraV2StageSnapshot";
export type { AuraV2MachineSnapshot } from "@/domain/states/auraV2StageSnapshot";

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
  | { readonly type: "DEFENSE_TURN_SUBMITTED" }
  | { readonly type: "DEFENSE_TURN_FAILED"; readonly returnToReady?: boolean }
  | { readonly type: "DEFENSE_TURN_ADVANCED" }
  | { readonly type: "DEFENSE_TURN_COMPLETED" }
  | { readonly type: "DEFENSE_CLOSING_SPEECH_STARTED" }
  | { readonly type: "DEFENSE_CLOSING_SPEECH_ENDED" }
  | { readonly type: "BACK_TO_WELCOME" };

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
      return transitionDefenseStage(current, event) ?? current;
  }
}
