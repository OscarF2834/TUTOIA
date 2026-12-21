import type { AuraV2ScriptId, AuraV2SpeechPayload } from "@/domain/models/auraV2";
import { requestBlobWithHeaders } from "@/infrastructure/api/httpClient";

export async function requestV2SpeechSynthesis(
  scriptId: AuraV2ScriptId,
  params: Readonly<Record<string, string>> = {},
  signal?: AbortSignal,
): Promise<AuraV2SpeechPayload> {
  const { blob, headers } = await requestBlobWithHeaders("/api/v2/aura/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ script_id: scriptId, params }),
    signal,
  });
  return {
    blob,
    scriptId: headers.get("X-Tutoia-V2-Script-Id") ?? scriptId,
    modelUsed: headers.get("X-Tutoia-Tts-Model") ?? "",
    fallbackReason: headers.get("X-Tutoia-Tts-Fallback-Reason"),
    speechFallbackHint: headers.get("X-Tutoia-Speech-Fallback"),
  };
}
