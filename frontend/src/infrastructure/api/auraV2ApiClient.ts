import type {
  AuraV2ScriptId,
  AuraV2SseEvent,
  AuraV2SpeechPayload,
} from "@/domain/models/auraV2";
import { createAuraV2SseParser } from "@/infrastructure/api/auraV2SseParser";
import { ApiHttpError, requestBlobWithHeaders } from "@/infrastructure/api/httpClient";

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

async function throwPreStreamError(response: Response): Promise<never> {
  let code = `HTTP_${response.status}`;
  let detail = `No fue posible iniciar el análisis (HTTP ${response.status}).`;
  try {
    const body = (await response.json()) as { detail?: unknown; code?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) detail = body.detail;
    if (typeof body.code === "string" && body.code.trim()) code = body.code;
  } catch {
    // Respuesta sin cuerpo JSON válido
  }
  throw new ApiHttpError(response.status, code, detail);
}

export async function requestV2FdcUploadStream(
  file: File,
  onEvent: (event: AuraV2SseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("fdc_type", "FDC_125");

  let response: Response;
  try {
    response = await fetch("/api/v2/aura/fdc/upload-stream", {
      method: "POST",
      body: formData,
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiHttpError(
      0,
      "NETWORK_ERROR",
      "No fue posible conectar con el servicio de análisis.",
    );
  }

  if (!response.ok) {
    await throwPreStreamError(response);
  }

  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("text/event-stream")) {
    throw new ApiHttpError(
      502,
      "SSE_INVALID_CONTENT_TYPE",
      "La respuesta recibida no corresponde a un flujo de análisis válido.",
    );
  }
  if (!response.body) {
    throw new ApiHttpError(502, "SSE_EMPTY_BODY", "No se recibió respuesta del análisis.");
  }

  const parser = createAuraV2SseParser(onEvent);
  const decoder = new TextDecoder("utf-8");
  const reader = response.body.getReader();

  try {
    while (!parser.hasReceivedTerminal()) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
    if (!parser.hasReceivedTerminal()) {
      parser.feed(decoder.decode());
      parser.flush();
    }
    if (!parser.hasReceivedTerminal()) {
      throw new ApiHttpError(
        502,
        "SSE_INCOMPLETE_STREAM",
        "La conexión se cerró antes de recibir el resultado final.",
      );
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
