import type {
  AuraV2DefenseSession,
  AuraV2TranscriptionRequest,
  AuraV2ScriptId,
  AuraV2SseEvent,
  AuraV2SpeechPayload,
} from "@/domain/models/auraV2";
import { createAuraV2SseParser } from "@/infrastructure/api/auraV2SseParser";
import {
  ApiHttpError,
  httpRequest,
  requestBlobWithHeaders,
} from "@/infrastructure/api/httpClient";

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

interface V2SessionResponseDto {
  session_id: string;
  document_id: string;
  experience_version: string;
  jury_profile: string;
  state: string;
  current_question_index: number;
  total_questions: number;
  max_follow_ups_per_question: number;
  active_question: {
    index: number;
    thematic_axis: string;
    question_text: string;
    source_section: string;
    is_follow_up: boolean;
  } | null;
  evaluation_criteria: Array<{ code: string; label: string; weight: number }>;
  custom_vocabulary: string[];
  idempotent_reused: boolean;
  ai_fallback_used: boolean;
  planning_model_used: string;
  created_at: string;
  completed_at: string | null;
}

function mapV2SessionDto(dto: V2SessionResponseDto): AuraV2DefenseSession {
  return {
    sessionId: dto.session_id,
    documentId: dto.document_id,
    experienceVersion: dto.experience_version,
    juryProfile: dto.jury_profile,
    state: dto.state,
    currentQuestionIndex: dto.current_question_index,
    totalQuestions: dto.total_questions,
    maxFollowUpsPerQuestion: dto.max_follow_ups_per_question,
    activeQuestion: dto.active_question
      ? {
          index: dto.active_question.index,
          thematicAxis: dto.active_question.thematic_axis,
          questionText: dto.active_question.question_text,
          sourceSection: dto.active_question.source_section,
          isFollowUp: dto.active_question.is_follow_up,
        }
      : null,
    evaluationCriteria: dto.evaluation_criteria,
    customVocabulary: dto.custom_vocabulary,
    idempotentReused: dto.idempotent_reused,
    aiFallbackUsed: dto.ai_fallback_used,
    planningModelUsed: dto.planning_model_used,
    createdAt: dto.created_at,
    completedAt: dto.completed_at,
  };
}

export async function requestV2CreateDefenseSession(
  documentId: string,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<AuraV2DefenseSession> {
  const dto = await httpRequest<V2SessionResponseDto>("/api/v2/aura/sessions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      document_id: documentId,
      jury_profile: "ESTANDAR_UTS",
      idempotency_key: idempotencyKey,
    }),
    signal,
  });
  return mapV2SessionDto(dto);
}

export async function requestV2GetDefenseSession(
  sessionId: string,
  signal?: AbortSignal,
): Promise<AuraV2DefenseSession> {
  const dto = await httpRequest<V2SessionResponseDto>(
    `/api/v2/aura/sessions/${encodeURIComponent(sessionId)}`,
    { signal },
  );
  return mapV2SessionDto(dto);
}

export async function requestV2SessionSpeechSynthesis(
  sessionId: string,
  signal?: AbortSignal,
): Promise<AuraV2SpeechPayload> {
  const { blob, headers } = await requestBlobWithHeaders(
    `/api/v2/aura/sessions/${encodeURIComponent(sessionId)}/speech`,
    { method: "POST", signal },
  );
  return {
    blob,
    scriptId: headers.get("X-Tutoia-V2-Script-Id") ?? "SESSION_ACTIVE_QUESTION",
    modelUsed: headers.get("X-Tutoia-Tts-Model") ?? "",
    fallbackReason: headers.get("X-Tutoia-Tts-Fallback-Reason"),
    speechFallbackHint: headers.get("X-Tutoia-Speech-Fallback"),
  };
}

export async function requestV2Transcription(
  request: AuraV2TranscriptionRequest,
  signal?: AbortSignal,
): Promise<string> {
  const body = new FormData();
  body.append("audio", request.audio, request.filename);
  body.append("question_index", String(request.questionIndex));
  body.append("is_follow_up", String(request.isFollowUp));
  const result = await httpRequest<{
    session_id: string;
    question_index: number;
    is_follow_up: boolean;
    transcript: string;
  }>(`/api/v2/aura/sessions/${encodeURIComponent(request.sessionId)}/transcriptions`, {
    method: "POST", body, signal,
  });
  if (
    result.session_id !== request.sessionId ||
    result.question_index !== request.questionIndex ||
    result.is_follow_up !== request.isFollowUp ||
    typeof result.transcript !== "string" ||
    !result.transcript.trim()
  ) {
    throw new Error("No se recibió una transcripción válida para esta pregunta.");
  }
  return result.transcript.trim();
}
