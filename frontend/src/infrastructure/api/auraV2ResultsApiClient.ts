import type {
  AuraV2DefenseResults,
  AuraV2SpeechPayload,
  AuraV2Verdict,
} from "@/domain/models/auraV2";
import { ApiHttpError, httpRequest, requestBlobWithHeaders } from "@/infrastructure/api/httpClient";

interface V2ResultCriterionDto {
  code: string;
  label: string;
  weight: number;
  average_score: number;
}

interface V2DefenseResultsDto {
  session_id: string;
  document_id: string;
  state: string;
  jury_profile: string;
  total_questions: number;
  total_turns_evaluated: number;
  overall_score: number;
  verdict: string;
  criteria: V2ResultCriterionDto[];
  criteria_averages: Record<string, number>;
  strengths: string[];
  improvements: string[];
  closing_message: string;
  human_in_the_loop_notice: string;
  completed_at: string | null;
}

const VALID_VERDICTS: readonly string[] = ["APROBADO", "APLAZADO", "NO_APROBADO"];

function invalidResultsError(detail: string): ApiHttpError {
  return new ApiHttpError(502, "RESULTS_INVALID_PAYLOAD", detail);
}

/** Obtiene los resultados persistidos del backend sin recalcular notas ni inventar datos. */
export async function requestV2DefenseResults(
  sessionId: string,
  signal?: AbortSignal,
): Promise<AuraV2DefenseResults> {
  const dto = await httpRequest<V2DefenseResultsDto>(
    `/api/v2/aura/sessions/${encodeURIComponent(sessionId)}/results`,
    { signal },
  );
  if (
    dto.session_id !== sessionId ||
    dto.state !== "COMPLETED" ||
    typeof dto.overall_score !== "number" ||
    !Number.isFinite(dto.overall_score) ||
    !VALID_VERDICTS.includes(dto.verdict) ||
    !Array.isArray(dto.criteria) ||
    dto.criteria.length === 0
  ) {
    throw invalidResultsError("No se recibieron resultados válidos para esta sustentación.");
  }
  return {
    sessionId: dto.session_id,
    documentId: dto.document_id,
    state: dto.state,
    juryProfile: dto.jury_profile,
    totalQuestions: dto.total_questions,
    totalTurnsEvaluated: dto.total_turns_evaluated,
    overallScore: dto.overall_score,
    verdict: dto.verdict as AuraV2Verdict,
    criteria: dto.criteria.map((c) => ({
      code: c.code,
      label: c.label,
      weight: c.weight,
      averageScore: c.average_score,
    })),
    criteriaAverages: { ...dto.criteria_averages },
    strengths: Array.isArray(dto.strengths) ? [...dto.strengths] : [],
    improvements: Array.isArray(dto.improvements) ? [...dto.improvements] : [],
    closingMessage: typeof dto.closing_message === "string" ? dto.closing_message : "",
    humanInTheLoopNotice:
      typeof dto.human_in_the_loop_notice === "string" ? dto.human_in_the_loop_notice : "",
    completedAt: dto.completed_at ?? null,
  };
}

/** Solicita la locución del mensaje de cierre persistido (sin cuerpo arbitrario). */
export async function requestV2ClosingSpeechSynthesis(
  sessionId: string,
  signal?: AbortSignal,
): Promise<AuraV2SpeechPayload> {
  const { blob, headers } = await requestBlobWithHeaders(
    `/api/v2/aura/sessions/${encodeURIComponent(sessionId)}/results/speech`,
    { method: "POST", signal },
  );
  return {
    blob,
    scriptId: headers.get("X-Tutoia-V2-Script-Id") ?? "SESSION_CLOSING",
    modelUsed: headers.get("X-Tutoia-Tts-Model") ?? "",
    fallbackReason: headers.get("X-Tutoia-Tts-Fallback-Reason"),
    speechFallbackHint: headers.get("X-Tutoia-Speech-Fallback"),
  };
}
