export type ReadyConfirmationIntent = "affirmative" | "negative" | "ambiguous";

const POSTPONEMENT_OR_NEGATION_PATTERNS: readonly RegExp[] = [
  /\bno\b/,
  /\btodavia\b/,
  /\baun\b/,
  /\bnecesito\b/,
  /\bdame\b/,
  /\bespera\b/,
  /\besperame\b/,
  /\besperar\b/,
  /\bun momento\b/,
  /\bun segundo\b/,
  /\bminutos?\b/,
  /\bsegundos?\b/,
  /\bun rato\b/,
  /\bmas tarde\b/,
  /\bdespues\b/,
  /\bluego\b/,
  /\bantes de (?:empezar|iniciar|comenzar)\b/,
  /\bcasi\b/,
  /\bdetente\b/,
  /^para\b/,
];

const CONDITIONAL_OR_DOUBT_PATTERNS: readonly RegExp[] = [
  /\bsi me\b/,
  /\bsi nos\b/,
  /\bsi puedes\b/,
  /\bsi podemos\b/,
  /\bcuando\b/,
  /\btal vez\b/,
  /\bquizas?\b/,
  /\bcreo que\b/,
  /\bsupongo\b/,
  /\bparece\b/,
  /\bdepende\b/,
  /\ba lo mejor\b/,
  /\bposiblemente\b/,
  /\bprobablemente\b/,
  /\bmas o menos\b/,
];

const EXPLICIT_AFFIRMATIVE_RE =
  /^(?:(?:si|ya|ok|okay|bueno|vale|claro)\s+)?(?:claro que si|por supuesto(?: que si)?|si estoy list[oa]|si estamos list[oa]s|estoy list[oa](?: para (?:empezar|iniciar|comenzar))?|estamos list[oa]s(?: para (?:empezar|iniciar|comenzar))?|list[oa]s?(?: para (?:empezar|iniciar|comenzar))?|estoy preparad[oa]|estamos preparad[oa]s|preparad[oa]s?|de acuerdo|hagamoslo|podemos (?:empezar|iniciar|comenzar)|vamos a (?:empezar|iniciar|comenzar)|comencemos|empecemos|iniciemos|adelante(?: (?:vamos|empecemos|iniciemos|comencemos))?|vamos(?: a ello)?|si|claro|dale)(?:\s+(?:adelante|comencemos|empecemos|iniciemos|vamos|por favor|gracias|aura|ya))?$/;

function normalizeSpanishUtterance(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyReadyConfirmation(rawTranscript: string): ReadyConfirmationIntent {
  const trimmed = rawTranscript.trim();
  if (!trimmed) return "ambiguous";

  // Las preguntas no confirman el inicio de la sustentación.
  if (trimmed.includes("?") || trimmed.includes("¿")) {
    return "ambiguous";
  }

  const normalized = normalizeSpanishUtterance(trimmed);
  if (!normalized) return "ambiguous";

  // Negación, aplazamiento o "casi" tienen prioridad absoluta para evitar falsos positivos.
  if (POSTPONEMENT_OR_NEGATION_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "negative";
  }

  // Solo frases afirmativas explícitas completas confirman el inicio (antes de condicionales ambiguos).
  if (EXPLICIT_AFFIRMATIVE_RE.test(normalized)) {
    return "affirmative";
  }

  // Condicionales y dudas se tratan como ambiguas (nunca confirman).
  if (CONDITIONAL_OR_DOUBT_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "ambiguous";
  }

  return "ambiguous";
}

export function extractNewFinalUtterance(previousFinal: string, nextFinal: string): string {
  const prev = previousFinal.trim();
  const next = nextFinal.trim();
  if (!next || next === prev) return "";
  if (prev && next.startsWith(prev)) {
    return next.slice(prev.length).trim();
  }
  return next;
}
