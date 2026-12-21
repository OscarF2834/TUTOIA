export type ReadyConfirmationIntent = "affirmative" | "negative" | "ambiguous";

const NEGATION_PATTERNS: readonly RegExp[] = [
  /\bno estoy list[oa]\b/,
  /\bno estamos list[oa]s\b/,
  /\btodavia no\b/,
  /\baun no\b/,
  /\bno todavia\b/,
  /\bno aun\b/,
  /\bno puedo\b/,
  /\bno podemos\b/,
  /\bno quiero\b/,
  /\bno gracias\b/,
  /\bnecesito un momento\b/,
  /\bdame un momento\b/,
  /\bdame un segundo\b/,
  /\bun momento\b/,
  /\bun segundo\b/,
  /\bespera\b/,
  /\besperame\b/,
  /\bmas tarde\b/,
  /\bno\b/,
];

const AFFIRMATIVE_PATTERNS: readonly RegExp[] = [
  /\bclaro que si\b/,
  /\bsi estoy list[oa]\b/,
  /\bsi estamos list[oa]s\b/,
  /\bestoy list[oa]\b/,
  /\bestamos list[oa]s\b/,
  /\blist[oa]s?\b/,
  /\bpor supuesto\b/,
  /\bde acuerdo\b/,
  /\bhagamoslo\b/,
  /\bcuando quieras\b/,
  /\bcomencemos\b/,
  /\bempecemos\b/,
  /\biniciemos\b/,
  /\bcomenzar\b/,
  /\bempezar\b/,
  /\biniciar\b/,
  /\badelante\b/,
  /\bvamos\b/,
  /\bclaro\b/,
  /\bsi\b/,
];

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
  const normalized = normalizeSpanishUtterance(rawTranscript);
  if (!normalized) return "ambiguous";

  // La negación tiene prioridad absoluta para evitar falsos positivos como "no estoy listo".
  if (NEGATION_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "negative";
  }
  if (AFFIRMATIVE_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "affirmative";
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
