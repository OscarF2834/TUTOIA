import type {
  AuraV2LiveSubtitleView,
  AuraV2LiveTranscriptEntry,
} from "@/domain/models/auraV2Live";

export type LiveTranscriptMode = "delta" | "revision" | "final";

const NO_SPACE_BEFORE_RE = /^[,.;:!?)}\]]/;
const NO_SPACE_AFTER_RE = /[¿¡({[\s]$/;

/**
 * Reconstruye transcripciones incrementales distinguiendo deltas, revisiones parciales y texto final.
 * Evita sobrescribir frases completas con el último fragmento y evita duplicar solapamientos.
 */
export function mergeIncrementalTranscript(
  existing: string,
  incoming: string,
  mode: LiveTranscriptMode = "delta",
): string {
  const prev = existing ?? "";
  const next = incoming ?? "";

  if (!next.trim()) {
    return prev;
  }

  // Las revisiones parciales (interim) reemplazan el buffer interino actual.
  if (mode === "revision") {
    return next.trim();
  }

  const prevTrim = prev.trim();
  const nextTrim = next.trim();

  if (!prevTrim) {
    return nextTrim;
  }

  // Si el proveedor envía el texto acumulado completo en un chunk posterior, reemplazar sin duplicar.
  if (nextTrim === prevTrim || prevTrim.endsWith(nextTrim)) {
    return prevTrim;
  }
  if (nextTrim.startsWith(prevTrim)) {
    return nextTrim;
  }

  if (mode === "final") {
    // Un fragmento final corto después de deltas acumulados se anexa respetando puntuación.
    if (NO_SPACE_BEFORE_RE.test(nextTrim) || NO_SPACE_AFTER_RE.test(prev)) {
      return `${prevTrim}${nextTrim}`;
    }
    return `${prevTrim} ${nextTrim}`;
  }

  // mode === "delta": respetar espacio inicial si el proveedor ya lo incluyó.
  if (/^\s/.test(next) || NO_SPACE_AFTER_RE.test(prev) || NO_SPACE_BEFORE_RE.test(nextTrim)) {
    return `${prevTrim}${/^\s/.test(next) ? " " : ""}${nextTrim}`;
  }

  // Verificar si es una continuación de palabra o una palabra nueva.
  return `${prevTrim} ${nextTrim}`;
}

/** Selecciona el último subtítulo visible de AURA y del estudiante desde el índice de la etapa. */
export function selectLatestLiveSubtitles(
  entries: readonly AuraV2LiveTranscriptEntry[],
  startIndex = 0,
): AuraV2LiveSubtitleView {
  let auraText: string | null = null;
  let auraIsFinal = false;
  let auraInterrupted = false;
  let userText: string | null = null;
  let userIsFinal = false;
  const safeStart = Math.max(0, Math.min(startIndex, entries.length));
  for (let i = safeStart; i < entries.length; i += 1) {
    const item = entries[i];
    if (!item.text.trim()) continue;
    if (item.speaker === "aura") {
      auraText = item.text;
      auraIsFinal = item.isFinal;
      auraInterrupted = Boolean(item.interrupted);
    } else if (item.speaker === "user") {
      userText = item.text;
      userIsFinal = item.isFinal;
    }
  }
  return { auraText, auraIsFinal, auraInterrupted, userText, userIsFinal };
}
