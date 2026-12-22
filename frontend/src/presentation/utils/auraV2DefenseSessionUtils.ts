import { ApiHttpError } from "@/infrastructure/api/httpClient";

export function generateStableKey(documentId: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `v2-def-${documentId.slice(0, 8)}-${rand}`.slice(0, 120);
}

/** Clave estable por respuesta: se reutiliza en cada reintento del mismo envío. */
export function buildTurnIdempotencyKey(sessionId: string, questionIndex: number, isFollowUp: boolean): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `v2-turn-${sessionId.slice(0, 8)}-q${questionIndex}${isFollowUp ? "f" : "m"}-${rand}`.slice(0, 120);
}

export function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const id = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(id);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export interface NarrationFailure {
  /** `session`: el backend rechazó la narración (404/409/422/429); `audio`: fallo recuperable de audio. */
  readonly kind: "session" | "audio";
  readonly message: string;
}

export function resolveNarrationFailure(err: unknown): NarrationFailure {
  const httpStatus =
    err instanceof ApiHttpError
      ? err.status
      : typeof err === "object" && err !== null && "status" in err
        ? (err as { status?: unknown }).status
        : null;
  if (httpStatus === 404 || httpStatus === 409 || httpStatus === 422 || httpStatus === 429) {
    const detail = err instanceof ApiHttpError ? err.detail : "";
    const message =
      httpStatus === 404
        ? "La sesión de sustentación ya no está disponible. Puedes iniciar una nueva."
        : httpStatus === 429
          ? "Se alcanzó el límite temporal de síntesis de voz. Puedes continuar leyendo o reintentar en unos segundos."
          : detail || "La sesión no se encuentra en un estado válido para narrar la pregunta.";
    return { kind: "session", message };
  }
  return {
    kind: "audio",
    message: "No fue posible reproducir el audio de la pregunta. Puedes reintentar o continuar leyendo.",
  };
}
