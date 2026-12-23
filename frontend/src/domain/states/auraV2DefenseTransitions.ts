import type { AuraV2MachineEvent } from "@/domain/states/auraV2StateMachine";
import { buildSnapshot, type AuraV2MachineSnapshot } from "@/domain/states/auraV2StageSnapshot";

/**
 * Transiciones de la sustentación oral (etapa 5). Devuelve `null` si el evento no pertenece
 * a esta etapa, de modo que la máquina principal conserve el snapshot actual.
 */
export function transitionDefenseStage(
  current: AuraV2MachineSnapshot,
  event: AuraV2MachineEvent,
): AuraV2MachineSnapshot | null {
  switch (event.type) {
    case "DEFENSE_INTRO_STARTED":
      return current.stage === "PREPARING_DEFENSE" ? buildSnapshot("PREPARING_DEFENSE", true, false, null, true) : current;
    case "DEFENSE_INTRO_ENDED":
      return current.stage === "PREPARING_DEFENSE" ? buildSnapshot("PREPARING_DEFENSE", true, false, null, false) : current;
    case "DEFENSE_SESSION_READY":
      return current.stage === "PREPARING_DEFENSE" ? buildSnapshot("DEFENSE_ACTIVE", true, false, null, false) : current;
    case "DEFENSE_SESSION_FAILED":
      return current.stage === "PREPARING_DEFENSE" ||
        current.stage === "DEFENSE_ACTIVE" ||
        current.stage === "DEFENSE_READY_TO_LISTEN" ||
        current.stage === "DEFENSE_EVALUATING_TURN"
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
    case "DEFENSE_TURN_SUBMITTED":
      return current.stage === "DEFENSE_ANSWER_CAPTURED" ||
        current.stage === "DEFENSE_READY_TO_LISTEN" ||
        current.stage === "DEFENSE_ACTIVE"
        ? buildSnapshot("DEFENSE_EVALUATING_TURN", true, false, null, false)
        : current;
    case "DEFENSE_TURN_FAILED":
      return current.stage === "DEFENSE_EVALUATING_TURN"
        ? buildSnapshot(
            event.returnToReady ? "DEFENSE_READY_TO_LISTEN" : "DEFENSE_ANSWER_CAPTURED",
            true,
            false,
            null,
            false,
          )
        : current;
    case "DEFENSE_TURN_ADVANCED":
      return current.stage === "DEFENSE_EVALUATING_TURN"
        ? buildSnapshot("DEFENSE_ACTIVE", true, false, null, false)
        : current;
    case "DEFENSE_TURN_COMPLETED":
      return current.stage === "DEFENSE_EVALUATING_TURN" ||
        current.stage === "PREPARING_DEFENSE" ||
        current.stage === "DEFENSE_ACTIVE" ||
        current.stage === "DEFENSE_READY_TO_LISTEN" ||
        current.stage === "DEFENSE_ANSWER_CAPTURED"
        ? buildSnapshot("DEFENSE_COMPLETED", true, false, null, false)
        : current;
    case "DEFENSE_CLOSING_SPEECH_STARTED":
      return current.stage === "DEFENSE_COMPLETED"
        ? buildSnapshot("DEFENSE_COMPLETED", true, false, current.lastNotice, true)
        : current;
    case "DEFENSE_CLOSING_SPEECH_ENDED":
      return current.stage === "DEFENSE_COMPLETED"
        ? buildSnapshot("DEFENSE_COMPLETED", true, false, current.lastNotice, false)
        : current;
    default:
      return null;
  }
}
