import type {
  AuraV2DefenseSession,
  AuraV2TurnRequest,
  AuraV2TurnResult,
} from "@/domain/models/auraV2";

/** Clasificación de un fallo al enviar un turno (reglas puras, sin I/O). */
export type AuraV2TurnFailureKind =
  /** Reintentable con la misma clave: red, 5xx, 429, tiempo de espera. */
  | "retry"
  /** El servidor rechazó el envío por estado/identidad: hay que reconciliar la sesión. */
  | "reconcile"
  /** El contenido no es aceptable (p. ej. demasiado breve): no reintentar igual. */
  | "rejected"
  /** La sesión ya no existe. */
  | "fatal";

export const AURA_V2_TURN_INCONSISTENT_CODE = "TURN_INCONSISTENT_RESPONSE";

interface HttpLikeError {
  readonly status?: unknown;
  readonly code?: unknown;
}

export function classifyTurnFailure(error: unknown): AuraV2TurnFailureKind {
  const err = (typeof error === "object" && error !== null ? error : {}) as HttpLikeError;
  if (err.code === AURA_V2_TURN_INCONSISTENT_CODE) return "reconcile";
  const status = typeof err.status === "number" ? err.status : null;
  if (status === 404) return "fatal";
  if (status === 409) return "reconcile";
  if (status === 413 || status === 422) return "rejected";
  return "retry";
}

/** ¿La sesión sigue mostrando exactamente la pregunta (o contrapregunta) que se respondió? */
export function isSameActivePrompt(
  session: AuraV2DefenseSession,
  request: Pick<AuraV2TurnRequest, "sessionId" | "questionIndex" | "isFollowUp">,
): boolean {
  const active = session.activeQuestion;
  return (
    session.sessionId === request.sessionId &&
    session.state !== "COMPLETED" &&
    active !== null &&
    active.index === request.questionIndex &&
    active.isFollowUp === request.isFollowUp
  );
}

/** Aplica el resultado confirmado de un turno sobre la sesión local sin conservar datos obsoletos. */
export function applyTurnResultToSession(
  session: AuraV2DefenseSession,
  result: AuraV2TurnResult,
): AuraV2DefenseSession {
  const completed = result.decision === "COMPLETED" || result.state === "COMPLETED";
  return {
    ...session,
    state: completed ? "COMPLETED" : result.state,
    currentQuestionIndex: result.currentQuestionIndex,
    totalQuestions: result.totalQuestions,
    maxFollowUpsPerQuestion: result.maxFollowUpsPerQuestion,
    activeQuestion: completed ? null : result.activeQuestion,
  };
}

export function isSessionCompleted(session: AuraV2DefenseSession): boolean {
  return session.state === "COMPLETED";
}

/** Evita que un reintento idempotente histórico haga retroceder una sesión más avanzada o completada. */
export function pickMostAdvancedSession(
  current: AuraV2DefenseSession,
  candidate: AuraV2DefenseSession,
): AuraV2DefenseSession {
  if (current.state === "COMPLETED") return current;
  if (candidate.state === "COMPLETED") return candidate;
  if (candidate.currentQuestionIndex < current.currentQuestionIndex) return current;
  if (
    candidate.currentQuestionIndex === current.currentQuestionIndex &&
    Boolean(current.activeQuestion?.isFollowUp) &&
    !candidate.activeQuestion?.isFollowUp
  ) {
    return current;
  }
  return candidate;
}

export const TURN_MESSAGES = {
  retry: "No fue posible evaluar tu respuesta. Tu grabación y su transcripción siguen disponibles; puedes reintentar.",
  busy: "AURA todavía está procesando tu respuesta. Espera unos segundos y reintenta.",
  rejected: "Tu respuesta no pudo evaluarse tal como está. Graba una respuesta más completa.",
  fatal: "La sesión de sustentación ya no está disponible. Puedes iniciar una nueva.",
  reconciled: "Tu sesión se sincronizó: continuamos con la pregunta vigente.",
} as const;
