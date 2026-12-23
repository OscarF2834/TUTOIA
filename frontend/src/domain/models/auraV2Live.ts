export type AuraV2LiveLabStatus =
  | "loading"
  | "disabled"
  | "ready"
  | "connecting"
  | "active"
  | "paused"
  | "expired"
  | "ended"
  | "error";

export type AuraV2LiveControllerStatus =
  | "idle"
  | "connecting"
  | "active"
  | "paused"
  | "expired"
  | "error";

export type AuraV2LiveNativeStage =
  | "WELCOME"
  | "UPLOAD"
  | "ANALYZING"
  | "SUMMARY"
  | "CONFIRMATION"
  | "DEFENSE_QUESTION"
  | "DEFENSE_EVALUATING"
  | "DEFENSE_COMPLETED";

export type AuraV2LiveUserIntent =
  | "CONFIRM_READY"
  | "REQUEST_MORE_TIME"
  | "REPEAT_INSTRUCTION"
  | "REQUEST_CLARIFICATION"
  | "FINISH_ANSWER"
  | "CONFIRM_SUBMIT";

export interface AuraV2LiveSubtitleView {
  readonly auraText: string | null;
  readonly auraIsFinal: boolean;
  readonly auraInterrupted: boolean;
  readonly userText: string | null;
  readonly userIsFinal: boolean;
}

export interface AuraV2LiveBackendStatus {
  readonly enabled: boolean;
  readonly nativeEnabled: boolean;
  readonly mockMode: boolean;
  readonly model: string;
  readonly fallbackModels: readonly string[];
  readonly voice: string;
  readonly language: string;
  readonly wsPath: string;
  readonly maxDurationSeconds: number;
  readonly silenceDurationMs?: number;
  readonly apiKeyConfigured: boolean;
}

export interface AuraV2LiveUsage {
  readonly promptTokens: number;
  readonly responseTokens: number;
  readonly totalTokens: number;
  readonly cachedTokens: number;
  readonly thoughtsTokens: number;
}

export interface AuraV2LiveAcademicContextPreview {
  readonly sessionId: string;
  readonly documentId: string;
  readonly projectTitle: string;
  readonly authorsGreeting: string;
  readonly juryProfile: string;
  readonly state: string;
  readonly activeQuestionIndex: number;
  readonly totalQuestions: number;
  readonly activeThematicAxis: string;
  readonly activeQuestionText: string;
  readonly activeSourceSection: string;
  readonly isFollowUp: boolean;
  readonly historyTurnsCount: number;
  readonly prepLatencyMs: number;
}

export interface AuraV2LiveLatencyStats {
  readonly count: number;
  readonly avgMs: number | null;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
}

export interface AuraV2LiveMetrics {
  readonly modelUsed: string;
  readonly voiceUsed: string;
  readonly academicSessionId: string | null;
  readonly contextPrepMs: number | null;
  readonly connectionMs: number | null;
  readonly firstAudioReceivedMs: number | null;
  readonly firstAudioPlayedMs: number | null;
  readonly receivedLatencyStats: AuraV2LiveLatencyStats;
  readonly playedLatencyStats: AuraV2LiveLatencyStats;
  readonly userTurnsCount: number;
  readonly auraTurnsCount: number;
  readonly providerTurnEvents: number;
  readonly turnsCompleted: number;
  readonly interruptionsCount: number;
  readonly usageMode: string;
  readonly lastUsage: AuraV2LiveUsage;
  readonly usage: AuraV2LiveUsage;
}

export interface AuraV2LiveTranscriptEntry {
  readonly id: string;
  readonly speaker: "user" | "aura";
  readonly text: string;
  readonly isFinal: boolean;
  readonly interrupted?: boolean;
  readonly timestamp: string;
}

const EMPTY_LATENCY_STATS: AuraV2LiveLatencyStats = {
  count: 0,
  avgMs: null,
  p50Ms: null,
  p95Ms: null,
};

const EMPTY_USAGE: AuraV2LiveUsage = {
  promptTokens: 0,
  responseTokens: 0,
  totalTokens: 0,
  cachedTokens: 0,
  thoughtsTokens: 0,
};

export const EMPTY_LIVE_METRICS: AuraV2LiveMetrics = {
  modelUsed: "",
  voiceUsed: "",
  academicSessionId: null,
  contextPrepMs: null,
  connectionMs: null,
  firstAudioReceivedMs: null,
  firstAudioPlayedMs: null,
  receivedLatencyStats: EMPTY_LATENCY_STATS,
  playedLatencyStats: EMPTY_LATENCY_STATS,
  userTurnsCount: 0,
  auraTurnsCount: 0,
  providerTurnEvents: 0,
  turnsCompleted: 0,
  interruptionsCount: 0,
  usageMode: "unknown",
  lastUsage: EMPTY_USAGE,
  usage: EMPTY_USAGE,
};
