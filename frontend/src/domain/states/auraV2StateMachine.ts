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
  | { readonly type: "BACK_TO_WELCOME" };

export interface AuraV2MachineSnapshot {
  readonly stage: AuraV2Stage;
  readonly visualState: AuraV2VisualState;
  readonly hasStartedExperience: boolean;
  readonly canContinue: boolean;
  readonly autoplayBlocked: boolean;
  readonly lastNotice: string | null;
}

export function deriveVisualStateForStage(stage: AuraV2Stage): AuraV2VisualState {
  switch (stage) {
    case "WELCOME_PREPARING_SPEECH":
      return "analizando";
    case "WELCOME_SPEAKING":
      return "hablando";
    case "WELCOME_IDLE":
    case "WELCOME_AUTOPLAY_BLOCKED":
    case "WELCOME_READY":
    case "AWAITING_DOCUMENT":
      return "bienvenida";
  }
}

export function createInitialAuraV2Snapshot(): AuraV2MachineSnapshot {
  return {
    stage: "WELCOME_IDLE",
    visualState: deriveVisualStateForStage("WELCOME_IDLE"),
    hasStartedExperience: false,
    canContinue: false,
    autoplayBlocked: false,
    lastNotice: null,
  };
}

function buildSnapshot(
  stage: AuraV2Stage,
  hasStartedExperience: boolean,
  autoplayBlocked: boolean,
  lastNotice: string | null,
): AuraV2MachineSnapshot {
  return {
    stage,
    visualState: deriveVisualStateForStage(stage),
    hasStartedExperience,
    canContinue: hasStartedExperience && stage !== "AWAITING_DOCUMENT",
    autoplayBlocked,
    lastNotice,
  };
}

export function transitionAuraV2State(
  current: AuraV2MachineSnapshot,
  event: AuraV2MachineEvent,
): AuraV2MachineSnapshot {
  if (event.type === "CONTINUE") {
    if (!current.hasStartedExperience && current.stage === "WELCOME_IDLE") {
      return current;
    }
    return buildSnapshot("AWAITING_DOCUMENT", true, false, null);
  }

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
      if (event.type === "SPEECH_STARTED") {
        return buildSnapshot("WELCOME_SPEAKING", true, false, null);
      }
      if (event.type === "AUTOPLAY_BLOCKED") {
        return buildSnapshot("WELCOME_AUTOPLAY_BLOCKED", true, true, null);
      }
      if (event.type === "SPEECH_FAILED") {
        return buildSnapshot("WELCOME_READY", true, false, event.reason);
      }
      if (event.type === "SPEECH_ENDED" || event.type === "SKIP_SPEECH") {
        return buildSnapshot("WELCOME_READY", true, false, null);
      }
      return current;

    case "WELCOME_AUTOPLAY_BLOCKED":
      if (event.type === "REQUEST_WELCOME_SPEECH" || event.type === "REPLAY_WELCOME") {
        return buildSnapshot("WELCOME_PREPARING_SPEECH", true, false, null);
      }
      if (event.type === "SPEECH_STARTED") {
        return buildSnapshot("WELCOME_SPEAKING", true, false, null);
      }
      if (event.type === "SKIP_SPEECH") {
        return buildSnapshot("WELCOME_READY", true, false, null);
      }
      return current;

    case "WELCOME_SPEAKING":
      if (event.type === "SPEECH_ENDED" || event.type === "SKIP_SPEECH") {
        return buildSnapshot("WELCOME_READY", true, false, null);
      }
      if (event.type === "SPEECH_FAILED") {
        return buildSnapshot("WELCOME_READY", true, false, event.reason);
      }
      return current;

    case "WELCOME_READY":
      if (event.type === "REPLAY_WELCOME" || event.type === "REQUEST_WELCOME_SPEECH") {
        return buildSnapshot("WELCOME_PREPARING_SPEECH", true, false, null);
      }
      return current;

    case "AWAITING_DOCUMENT":
      if (event.type === "BACK_TO_WELCOME") {
        return buildSnapshot("WELCOME_READY", true, false, null);
      }
      return current;
  }
}
