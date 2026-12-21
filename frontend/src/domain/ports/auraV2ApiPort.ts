import type {
  AuraV2ScriptId,
  AuraV2SseEvent,
  AuraV2SpeechPayload,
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
}
