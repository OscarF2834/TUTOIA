import type {
  AuraV2DefenseSession,
  AuraV2TranscriptionRequest,
  AuraV2ScriptId,
  AuraV2SpeechPayload,
  AuraV2SseEvent,
  AuraV2TurnRequest,
  AuraV2TurnResult,
} from "@/domain/models/auraV2";

export interface IAuraV2ApiPort {
  synthesizeV2Speech(
    scriptId: AuraV2ScriptId,
    params?: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ): Promise<AuraV2SpeechPayload>;

  streamFdcAnalysis(
    file: File,
    onEvent: (event: AuraV2SseEvent) => void,
    signal?: AbortSignal,
  ): Promise<void>;

  createV2DefenseSession(
    documentId: string,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<AuraV2DefenseSession>;

  getV2DefenseSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<AuraV2DefenseSession>;

  transcribeV2Answer(request: AuraV2TranscriptionRequest, signal?: AbortSignal): Promise<string>;

  synthesizeV2SessionSpeech(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<AuraV2SpeechPayload>;

  /** Evalúa una respuesta ya transcrita. Es idempotente por `idempotencyKey`. */
  submitV2Turn(request: AuraV2TurnRequest, signal?: AbortSignal): Promise<AuraV2TurnResult>;
}
