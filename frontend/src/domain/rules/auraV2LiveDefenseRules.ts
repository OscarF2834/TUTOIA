import type { AuraV2DefenseSession, AuraV2Stage } from "@/domain/models/auraV2";

export type LiveDefenseUtteranceKind =
  | "ANSWER"
  | "FINISH_ANSWER"
  | "CONFIRM_SUBMIT"
  | "CLARIFICATION"
  | "REPEAT"
  | "MORE_TIME"
  | "PAUSE_FILLER";

export type LiveDefenseTurnPhase =
  | "LISTENING"
  | "AWAITING_SUBMIT_CONFIRM"
  | "EVALUATING"
  | "REGISTERED"
  | "ERROR"
  | "REJECTED";

export interface ClassifiedDefenseUtterance {
  readonly kind: LiveDefenseUtteranceKind;
  readonly substantiveText: string;
}

export interface DefenseStudentStatus {
  readonly label: string;
  readonly tone:
    | "listening"
    | "processing"
    | "registered"
    | "confirming"
    | "followup"
    | "completed"
    | "error";
}

function normalizeText(raw: string): string {
  return (raw || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const REPEAT_PATTERNS = [
  "puedes repetir",
  "podrias repetir",
  "me repites",
  "repiteme",
  "repetir la pregunta",
  "otra vez la pregunta",
  "no escuche bien",
  "no te escuche",
  "no escuche",
  "de nuevo por favor",
];

const CLARIFICATION_PATTERNS = [
  "puedes aclarar",
  "podrias aclarar",
  "a que te refieres",
  "no entendi",
  "no entiendo",
  "puedes explicar",
  "me explicas",
  "mas claro",
  "dame un ejemplo",
  "en que sentido",
];

const MORE_TIME_PATTERNS = [
  "dame un momento",
  "danos un momento",
  "necesito un momento",
  "necesitamos un momento",
  "un momento",
  "un segundo",
  "espera",
  "esperame",
  "dejame pensar",
  "necesito pensar",
  "todavia no",
  "aun no",
  "me falta",
  "quiero agregar",
  "no he terminado",
  "dos minutos",
];

const FINISH_ANSWER_PATTERNS = [
  "esa es mi respuesta",
  "esa seria mi respuesta",
  "ya termine",
  "eso seria todo",
  "eso es todo",
  "con eso concluyo",
  "hasta ahi mi respuesta",
  "hasta ahi",
  "puedes evaluar",
  "terminamos la respuesta",
  "listo con mi respuesta",
  "termine mi respuesta",
  "fin de mi respuesta",
  "puedes registrarla",
  "puedes enviar mi respuesta",
];

const PURE_FILLER_TOKENS = new Set([
  "eh",
  "ehh",
  "ehhh",
  "em",
  "emm",
  "mmm",
  "mm",
  "bueno",
  "pues",
  "este",
  "a",
  "ver",
  "ok",
  "okey",
  "listo",
  "si",
  "claro",
  "aja",
  "vale",
  "hmm",
  "ya",
]);

const CONFIRM_SUBMIT_PATTERNS = [
  "si",
  "claro",
  "claro que si",
  "dale",
  "correcto",
  "listo",
  "ya",
  "asi esta bien",
  "enviala",
  "registrala",
  "si por favor",
  "si ya termine",
  "si registrala",
  "si enviala",
  "adelante",
  "de acuerdo",
  "si gracias",
];

const DENY_SUBMIT_PATTERNS = ["no", "no todavia", "no espera", "todavia no", "aun no", "espera"];

const FINISH_STRIP_RE =
  /(?:[,.;:\s-]*(?:esa es mi respuesta|esa ser[ií]a mi respuesta|ya termin[eé]|eso ser[ií]a todo|eso es todo|con eso concluyo|hasta ah[ií] mi respuesta|hasta ah[ií]|puedes evaluar(?:la)?|terminamos la respuesta|listo con mi respuesta|termin[eé] mi respuesta|fin de mi respuesta|puedes registrarla|puedes enviar mi respuesta)[.!?]*)\s*$/i;

export function countAnalyzableWords(text: string): number {
  const norm = normalizeText(text);
  if (!norm) return 0;
  return norm.split(" ").filter((tok) => tok.length >= 1).length;
}

export function appendDefenseAnswerSegment(existing: string, segment: string): string {
  const prev = (existing || "").trim();
  const next = (segment || "").trim();
  if (!next) return prev;
  if (!prev) return next;
  const prevNorm = normalizeText(prev);
  const nextNorm = normalizeText(next);
  if (!nextNorm || prevNorm === nextNorm || prevNorm.endsWith(nextNorm)) {
    return prev;
  }
  if (nextNorm.startsWith(prevNorm)) {
    return next;
  }
  const sep = /[.!?]$/.test(prev) || /^[,.;:!?]/.test(next) ? " " : ". ";
  return `${prev}${sep}${next}`.replace(/\s+/g, " ").trim();
}

export function classifyDefenseUtterance(
  transcript: string,
  options: { awaitingSubmitConfirm: boolean; hasAccumulatedAnswer: boolean },
): ClassifiedDefenseUtterance {
  const clean = (transcript || "").trim();
  const norm = normalizeText(clean);
  if (!norm) {
    return { kind: "PAUSE_FILLER", substantiveText: "" };
  }

  if (REPEAT_PATTERNS.some((p) => norm.includes(p))) {
    return { kind: "REPEAT", substantiveText: "" };
  }

  const wordCount = countAnalyzableWords(clean);
  const isShortQuestion =
    wordCount <= 14 && (clean.includes("?") || clean.includes("¿"));
  if (CLARIFICATION_PATTERNS.some((p) => norm.includes(p)) || isShortQuestion) {
    return { kind: "CLARIFICATION", substantiveText: "" };
  }

  if (MORE_TIME_PATTERNS.some((p) => norm.includes(p))) {
    return { kind: "MORE_TIME", substantiveText: "" };
  }

  if (options.awaitingSubmitConfirm && options.hasAccumulatedAnswer) {
    if (DENY_SUBMIT_PATTERNS.some((p) => norm === p || norm.startsWith(`${p} `))) {
      return { kind: "MORE_TIME", substantiveText: "" };
    }
    const tokens = norm.split(" ");
    const hasNo = tokens.includes("no");
    if (
      !hasNo &&
      (CONFIRM_SUBMIT_PATTERNS.some((p) => norm === p || norm.startsWith(`${p} `)) ||
        (tokens.includes("si") && tokens.length <= 5))
    ) {
      return { kind: "CONFIRM_SUBMIT", substantiveText: "" };
    }
  }

  if (FINISH_ANSWER_PATTERNS.some((p) => norm.includes(p))) {
    const stripped = clean.replace(FINISH_STRIP_RE, "").trim().replace(/[,.;:-]+$/, "").trim();
    const substantiveText = countAnalyzableWords(stripped) >= 2 ? stripped : "";
    return { kind: "FINISH_ANSWER", substantiveText };
  }

  if (wordCount < 4) {
    const tokens = norm.split(" ");
    const allFillers = tokens.every((tok) => PURE_FILLER_TOKENS.has(tok));
    if (allFillers) {
      return { kind: "PAUSE_FILLER", substantiveText: "" };
    }
    return { kind: "PAUSE_FILLER", substantiveText: options.hasAccumulatedAnswer ? clean : "" };
  }

  return { kind: "ANSWER", substantiveText: clean };
}

export function shouldPromptOralSubmitConfirmation(
  accumulatedText: string,
  substantiveSegmentsCount: number,
): boolean {
  const words = countAnalyzableWords(accumulatedText);
  return words >= 15 || (substantiveSegmentsCount >= 2 && words >= 8);
}

export function resolveDefenseStudentStatus(params: {
  stage: AuraV2Stage;
  session: AuraV2DefenseSession | null;
  livePhase: LiveDefenseTurnPhase;
  isAuraSpeaking: boolean;
  isUserSpeaking: boolean;
}): DefenseStudentStatus {
  const { stage, session, livePhase, isAuraSpeaking, isUserSpeaking } = params;
  if (stage === "DEFENSE_COMPLETED" || session?.state === "COMPLETED") {
    return { label: "Sustentación finalizada", tone: "completed" };
  }
  if (stage === "DEFENSE_EVALUATING_TURN" || livePhase === "EVALUATING") {
    return { label: "Procesando respuesta", tone: "processing" };
  }
  if (livePhase === "REGISTERED") {
    return { label: "Respuesta registrada", tone: "registered" };
  }
  if (livePhase === "ERROR" || livePhase === "REJECTED") {
    return { label: "Respuesta pendiente", tone: "error" };
  }
  if (livePhase === "AWAITING_SUBMIT_CONFIRM") {
    return { label: "Confirmando respuesta", tone: "confirming" };
  }
  if (session?.activeQuestion?.isFollowUp) {
    return { label: "Contrapregunta", tone: "followup" };
  }
  if (isUserSpeaking) {
    return { label: "Escuchando", tone: "listening" };
  }
  if (session?.activeQuestion && !isAuraSpeaking) {
    return {
      label: `Pregunta ${session.activeQuestion.index + 1} de ${session.totalQuestions}`,
      tone: "listening",
    };
  }
  return { label: "Escuchando", tone: "listening" };
}
