import { useEffect, useRef, useState } from "react";
import type { AuraV2DefenseSession } from "@/domain/models/auraV2";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import type { OralCapturedClip } from "./useAuraV2OralCapture";

type Result =
  | { status: "idle" | "pending" }
  | { status: "error"; message: string }
  | { status: "ready"; transcript: string };

function explainError(error: unknown): string {
  if (error instanceof ApiHttpError) {
    switch (error.status) {
      case 404:
      case 409: return "La pregunta ya no está activa. Revisa la sesión antes de continuar.";
      case 413: return "El audio es demasiado grande. Graba una respuesta más breve.";
      case 415: return "No se reconoce el formato del audio. Vuelve a grabar la respuesta.";
      case 422: return "No se distinguió la voz. Escucha el audio y vuelve a grabarlo si hace falta.";
      case 429: return "Espera unos segundos antes de volver a transcribir.";
      case 503: return "La transcripción todavía no está configurada.";
    }
  }
  return "No fue posible transcribir. Tu grabación sigue disponible para reintentar.";
}

/** La reproducción de la pregunta no cambia la identidad de la respuesta. */
export function useAuraV2Transcription(session: AuraV2DefenseSession | null, clip: OralCapturedClip | null) {
  const question = session?.activeQuestion;
  const key = session && question && clip
    ? [session.sessionId, question.index, question.isFollowUp, clip.playbackUrl].join("|")
    : null;
  const [result, setResult] = useState<{ key: string; value: Result } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const value: Result = result?.key === key ? result.value : { status: "idle" };

  useEffect(() => {
    setResult(null);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [key]);

  async function transcribe() {
    if (!key || !session || !question || !clip || pending.current || value.status === "ready") return;
    const controller = new AbortController();
    pending.current = controller;
    setResult({ key, value: { status: "pending" } });
    try {
      const transcript = await tutoiaApi.transcribeV2Answer({
        sessionId: session.sessionId,
        questionIndex: question.index,
        isFollowUp: question.isFollowUp,
        audio: clip.blob,
        filename: clip.filename,
      }, controller.signal);
      if (!controller.signal.aborted) setResult({ key, value: { status: "ready", transcript } });
    } catch (error) {
      if (!controller.signal.aborted) setResult({ key, value: { status: "error", message: explainError(error) } });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  function cancel() {
    pending.current?.abort();
    pending.current = null;
    setResult(null);
  }

  return { value, transcribe, cancel };
}

export type AuraV2Transcription = ReturnType<typeof useAuraV2Transcription>;
