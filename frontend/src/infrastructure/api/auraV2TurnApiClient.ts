import type {
  AuraV2ActiveQuestion,
  AuraV2TurnDecision,
  AuraV2TurnRequest,
  AuraV2TurnResult,
} from "@/domain/models/auraV2";
import { AURA_V2_TURN_INCONSISTENT_CODE } from "@/domain/rules/auraV2TurnRules";
import { ApiHttpError, httpRequest } from "@/infrastructure/api/httpClient";

/** Solo se declaran los campos que la UI puede usar: no se mapean calificaciones ni criterios. */
interface V2TurnResponseDto {
  session_id: string;
  state: string;
  decision: string;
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
  evaluated_turn: { question_index: number; is_follow_up: boolean };
  idempotent_reused: boolean;
}

const DECISIONS: readonly string[] = ["FOLLOW_UP", "NEXT_QUESTION", "COMPLETED"];

function inconsistent(detail: string): ApiHttpError {
  return new ApiHttpError(502, AURA_V2_TURN_INCONSISTENT_CODE, detail);
}

function mapActiveQuestion(dto: V2TurnResponseDto["active_question"]): AuraV2ActiveQuestion | null {
  if (!dto) return null;
  return {
    index: dto.index,
    thematicAxis: dto.thematic_axis,
    questionText: dto.question_text,
    sourceSection: dto.source_section,
    isFollowUp: dto.is_follow_up,
  };
}

function validateAgainstRequest(dto: V2TurnResponseDto, request: AuraV2TurnRequest): AuraV2TurnDecision {
  if (
    dto.session_id !== request.sessionId ||
    !dto.evaluated_turn ||
    dto.evaluated_turn.question_index !== request.questionIndex ||
    dto.evaluated_turn.is_follow_up !== request.isFollowUp ||
    !DECISIONS.includes(dto.decision)
  ) {
    throw inconsistent("La respuesta del servidor no corresponde al turno enviado.");
  }
  const decision = dto.decision as AuraV2TurnDecision;
  if (decision === "COMPLETED") {
    if (dto.state !== "COMPLETED" || dto.active_question !== null) {
      throw inconsistent("El cierre de la sustentación llegó con un estado inconsistente.");
    }
    return decision;
  }
  const active = dto.active_question;
  if (!active || dto.state === "COMPLETED" || active.index !== dto.current_question_index) {
    throw inconsistent("La siguiente pregunta llegó con datos inconsistentes.");
  }
  if (decision === "FOLLOW_UP" && (!active.is_follow_up || active.index !== request.questionIndex)) {
    throw inconsistent("La contrapregunta no corresponde a la pregunta respondida.");
  }
  if (decision === "NEXT_QUESTION" && (active.is_follow_up || active.index <= request.questionIndex)) {
    throw inconsistent("La siguiente pregunta no avanza respecto a la respondida.");
  }
  return decision;
}

export async function requestV2SubmitTurn(
  request: AuraV2TurnRequest,
  signal?: AbortSignal,
): Promise<AuraV2TurnResult> {
  const dto = await httpRequest<V2TurnResponseDto>(
    `/api/v2/aura/sessions/${encodeURIComponent(request.sessionId)}/turns`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": request.idempotencyKey,
      },
      body: JSON.stringify({
        question_index: request.questionIndex,
        is_follow_up: request.isFollowUp,
        transcript_text: request.transcriptText,
        input_mode: "AUDIO",
        idempotency_key: request.idempotencyKey,
      }),
      signal,
    },
  );
  const decision = validateAgainstRequest(dto, request);
  return {
    sessionId: dto.session_id,
    state: dto.state,
    decision,
    currentQuestionIndex: dto.current_question_index,
    totalQuestions: dto.total_questions,
    maxFollowUpsPerQuestion: dto.max_follow_ups_per_question,
    activeQuestion: mapActiveQuestion(dto.active_question),
    idempotentReused: Boolean(dto.idempotent_reused),
  };
}
