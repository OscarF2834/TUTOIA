export type AuraV2ScriptId =
  | "WELCOME_INTRO"
  | "REQUEST_FDC_125"
  | "ANALYSIS_STARTED"
  | "ANALYSIS_REVIEWING_OBJECTIVES"
  | "ANALYSIS_REVIEWING_METHODOLOGY"
  | "ANALYSIS_COMPLETED_WITH_METADATA"
  | "ANALYSIS_COMPLETED_GENERIC"
  | "ASK_READY_CONFIRMATION"
  | "DEFENSE_STARTING"
  | "INTERRUPT_ACKNOWLEDGED";

export type AuraV2VisualState =
  | "bienvenida"
  | "hablando"
  | "escuchando"
  | "analizando"
  | "evaluando"
  | "finalizado";

export const AURA_V2_VISUAL_STATES: readonly AuraV2VisualState[] = [
  "bienvenida",
  "hablando",
  "escuchando",
  "analizando",
  "evaluando",
  "finalizado",
];

export type AuraV2Stage =
  | "WELCOME_IDLE"
  | "WELCOME_PREPARING_SPEECH"
  | "WELCOME_SPEAKING"
  | "WELCOME_AUTOPLAY_BLOCKED"
  | "WELCOME_READY"
  | "REQUESTING_DOCUMENT"
  | "AWAITING_DOCUMENT"
  | "DOCUMENT_SELECTED"
  | "DOCUMENT_ERROR"
  | "DOCUMENT_READY_FOR_ANALYSIS"
  | "ANALYZING_DOCUMENT"
  | "DOCUMENT_SUMMARY"
  | "AWAITING_READY_CONFIRM"
  | "PREPARING_DEFENSE"
  | "DEFENSE_ACTIVE"
  | "DEFENSE_READY_TO_LISTEN"
  | "DEFENSE_REQUESTING_PERMISSION"
  | "DEFENSE_LISTENING"
  | "DEFENSE_PROCESSING_AUDIO"
  | "DEFENSE_ANSWER_CAPTURED"
  | "DEFENSE_EVALUATING_TURN"
  | "DEFENSE_COMPLETED"
  | "DEFENSE_ERROR";

export interface AuraV2ActiveQuestion {
  readonly index: number;
  readonly thematicAxis: string;
  readonly questionText: string;
  readonly sourceSection: string;
  readonly isFollowUp: boolean;
}

export interface AuraV2EvaluationCriterion {
  readonly code: string;
  readonly label: string;
  readonly weight: number;
}

export interface AuraV2DefenseSession {
  readonly sessionId: string;
  readonly documentId: string;
  readonly experienceVersion: string;
  readonly juryProfile: string;
  readonly state: string;
  readonly currentQuestionIndex: number;
  readonly totalQuestions: number;
  readonly maxFollowUpsPerQuestion: number;
  readonly activeQuestion: AuraV2ActiveQuestion | null;
  readonly evaluationCriteria: readonly AuraV2EvaluationCriterion[];
  readonly customVocabulary: readonly string[];
  readonly idempotentReused: boolean;
  readonly aiFallbackUsed: boolean;
  readonly planningModelUsed: string;
  readonly createdAt: string;
  readonly completedAt: string | null;
}

export type ReadyMicStatus =
  | "idle"
  | "prompting"
  | "listening"
  | "denied"
  | "no-speech"
  | "unsupported"
  | "paused"
  | "error";

export type AuraV2SseEventType =
  | "document_received"
  | "validation_started"
  | "validation_completed"
  | "extraction_started"
  | "extraction_completed"
  | "analysis_started"
  | "analysis_completed"
  | "analysis_error";

export interface AuraV2SseEvent {
  readonly analysisId: string;
  readonly eventId: string;
  readonly event: AuraV2SseEventType;
  readonly seq: number;
  readonly timestamp: string;
  readonly messageCode: string;
  readonly data: Readonly<Record<string, unknown>>;
}

export interface AuraV2AnalysisProgress {
  readonly analysisId: string;
  readonly event: AuraV2SseEventType;
  readonly label: string;
}

export interface AuraV2SelectedDocument {
  readonly file: File;
  readonly name: string;
  readonly sizeBytes: number;
  readonly extension: string;
}

export type AuraV2TelemetrySource = "none" | "output" | "microphone";

export interface AuraV2AudioTelemetry {
  readonly audioLevel: number;
  readonly frequencyBins: readonly number[];
  readonly source: AuraV2TelemetrySource;
}

export type AuraV2VoiceEngine = "edge" | "gemini-opt-in" | "browser" | "text-only";

export interface AuraV2VoicePlaybackStatus {
  readonly engine: AuraV2VoiceEngine;
  readonly modelUsed: string;
  readonly fallbackReason: string | null;
  readonly voiceName: string | null;
  readonly isLocalBrowserVoice: boolean | null;
}

export interface AuraV2SpeechPayload {
  readonly blob: Blob;
  readonly scriptId: string;
  readonly modelUsed: string;
  readonly fallbackReason: string | null;
  readonly speechFallbackHint: string | null;
}

export interface AuraV2BrowserVoiceProbe {
  readonly supported: boolean;
  readonly selectedVoiceName: string | null;
  readonly selectedLang: string | null;
  readonly hasLocalSpanishVoice: boolean;
  readonly totalSpanishVoices: number;
}

export const IDLE_AURA_V2_TELEMETRY: AuraV2AudioTelemetry = {
  audioLevel: 0,
  frequencyBins: new Array<number>(32).fill(0),
  source: "none",
};

export interface AuraV2TranscriptionRequest {
  readonly sessionId: string;
  readonly questionIndex: number;
  readonly isFollowUp: boolean;
  readonly audio: Blob;
  readonly filename: string;
}

export type AuraV2TurnDecision = "FOLLOW_UP" | "NEXT_QUESTION" | "COMPLETED";

/** Respuesta ya transcrita; el audio no se vuelve a enviar ni a transcribir. */
export interface AuraV2TurnRequest {
  readonly sessionId: string;
  readonly questionIndex: number;
  readonly isFollowUp: boolean;
  readonly transcriptText: string;
  readonly idempotencyKey: string;
}

/**
 * Resultado público mínimo de un turno. Deliberadamente NO incluye calificaciones,
 * criterios ni retroalimentación parcial: AURA no revela resultados durante la conversación.
 */
export interface AuraV2TurnResult {
  readonly sessionId: string;
  readonly state: string;
  readonly decision: AuraV2TurnDecision;
  readonly currentQuestionIndex: number;
  readonly totalQuestions: number;
  readonly maxFollowUpsPerQuestion: number;
  readonly activeQuestion: AuraV2ActiveQuestion | null;
  readonly idempotentReused: boolean;
}

export type AuraV2Verdict = "APROBADO" | "APLAZADO" | "NO_APROBADO";

export interface AuraV2ResultCriterion {
  readonly code: string;
  readonly label: string;
  readonly weight: number;
  readonly averageScore: number;
}

export interface AuraV2DefenseResults {
  readonly sessionId: string;
  readonly documentId: string;
  readonly state: string;
  readonly juryProfile: string;
  readonly totalQuestions: number;
  readonly totalTurnsEvaluated: number;
  readonly overallScore: number;
  readonly verdict: AuraV2Verdict;
  readonly criteria: readonly AuraV2ResultCriterion[];
  readonly criteriaAverages: Readonly<Record<string, number>>;
  readonly strengths: readonly string[];
  readonly improvements: readonly string[];
  readonly closingMessage: string;
  readonly humanInTheLoopNotice: string;
  readonly completedAt: string | null;
}
