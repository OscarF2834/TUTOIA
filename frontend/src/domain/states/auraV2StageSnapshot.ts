import type { AuraV2Stage, AuraV2VisualState } from "@/domain/models/auraV2";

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

export const DOCUMENT_STAGES: ReadonlySet<AuraV2Stage> = new Set<AuraV2Stage>([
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
  "DEFENSE_EVALUATING_TURN",
  "DEFENSE_COMPLETED",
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
    case "DEFENSE_EVALUATING_TURN":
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
    case "DEFENSE_COMPLETED":
      return isSummarySpeaking ? "hablando" : "finalizado";
    case "DEFENSE_READY_TO_LISTEN":
    case "DEFENSE_ANSWER_CAPTURED":
    case "DEFENSE_ERROR":
      return "bienvenida";
    default:
      return "bienvenida";
  }
}

export function buildSnapshot(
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
