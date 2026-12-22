import { useCallback, useEffect, useRef, useState } from "react";
import type { AuraV2DefenseSession, AuraV2ScriptId } from "@/domain/models/auraV2";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import type { PlayScriptHooks } from "@/presentation/hooks/useAuraV2VoicePlayback";

export type DefenseAudioIssue = "blocked" | "failed" | null;

export interface UseAuraV2DefenseSessionDeps {
  readonly playScript: (
    scriptId: AuraV2ScriptId,
    params?: Readonly<Record<string, string>>,
    options?: { trackAsDocumentPrompt?: boolean; allowAutoplayBlocked?: boolean; hooks?: PlayScriptHooks },
  ) => Promise<string>;
  readonly playSessionSpeech: (
    sessionId: string,
    fallbackText: string,
    hooks?: PlayScriptHooks,
  ) => Promise<string>;
  readonly stopSpeech: () => void;
  readonly onIntroStarted: () => void;
  readonly onIntroEnded: () => void;
  readonly onSessionReady: () => void;
  readonly onSessionFailed: (reason: string) => void;
  readonly onQuestionSpeechStarted: () => void;
  readonly onQuestionSpeechEnded: () => void;
  readonly onQuestionAudioUnavailable: (reason: string) => void;
}

function generateStableKey(documentId: string): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `v2-def-${documentId.slice(0, 8)}-${rand}`.slice(0, 120);
}

function waitMs(ms: number, signal: AbortSignal): Promise<void> {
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

export function useAuraV2DefenseSession(deps: UseAuraV2DefenseSessionDeps) {
  const [defenseSession, setDefenseSession] = useState<AuraV2DefenseSession | null>(null);
  const [isVoiceBusy, setIsVoiceBusy] = useState(false);
  const [audioIssue, setAudioIssue] = useState<DefenseAudioIssue>(null);

  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const voiceBusyRef = useRef(false);
  const keysByDocRef = useRef<Map<string, string>>(new Map());
  const sessionRef = useRef<AuraV2DefenseSession | null>(null);
  sessionRef.current = defenseSession;
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const setBusy = useCallback((busy: boolean) => {
    voiceBusyRef.current = busy;
    if (mountedRef.current) setIsVoiceBusy(busy);
  }, []);

  const getOrCreateIdempotencyKey = useCallback((documentId: string): string => {
    const existing = keysByDocRef.current.get(documentId);
    if (existing) return existing;
    const created = generateStableKey(documentId);
    keysByDocRef.current.set(documentId, created);
    return created;
  }, []);

  const narrateActiveQuestion = useCallback(
    async (session: AuraV2DefenseSession, expectedRunId: number) => {
      const activeQ = session.activeQuestion;
      if (!activeQ) return;
      setBusy(true);
      setAudioIssue(null);
      try {
        const outcome = await depsRef.current.playSessionSpeech(session.sessionId, activeQ.questionText, {
          onStarted: () => {
            if (mountedRef.current && runIdRef.current === expectedRunId) {
              depsRef.current.onQuestionSpeechStarted();
            }
          },
        });
        if (!mountedRef.current || runIdRef.current !== expectedRunId) return;
        if (outcome === "tts" || outcome === "browser") {
          setAudioIssue(null);
          depsRef.current.onQuestionSpeechEnded();
        } else if (outcome === "blocked") {
          setAudioIssue("blocked");
          depsRef.current.onQuestionAudioUnavailable(
            "El navegador bloqueó el audio automático. Pulsa «Escuchar pregunta» o «Continuar leyendo».",
          );
        } else if (outcome === "failed") {
          setAudioIssue("failed");
          depsRef.current.onQuestionAudioUnavailable(
            "No fue posible reproducir el audio de la pregunta. Puedes reintentar o continuar leyendo.",
          );
        }
      } catch (err) {
        if (!mountedRef.current || runIdRef.current !== expectedRunId) return;
        const httpStatus =
          err instanceof ApiHttpError
            ? err.status
            : typeof err === "object" && err !== null && "status" in err
              ? (err as { status?: unknown }).status
              : null;
        if (httpStatus === 404 || httpStatus === 409 || httpStatus === 422 || httpStatus === 429) {
          const detail = err instanceof ApiHttpError ? err.detail : "";
          const msg =
            httpStatus === 404
              ? "La sesión de sustentación ya no está disponible. Puedes iniciar una nueva."
              : httpStatus === 429
                ? "Se alcanzó el límite temporal de síntesis de voz. Puedes continuar leyendo o reintentar en unos segundos."
                : detail || "La sesión no se encuentra en un estado válido para narrar la pregunta.";
          depsRef.current.onSessionFailed(msg);
          return;
        }
        setAudioIssue("failed");
        depsRef.current.onQuestionAudioUnavailable(
          "No fue posible reproducir el audio de la pregunta. Puedes reintentar o continuar leyendo.",
        );
      } finally {
        if (runIdRef.current === expectedRunId) setBusy(false);
      }
    },
    [setBusy],
  );

  const startDefense = useCallback(
    async (documentId: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const runId = ++runIdRef.current;
      setAudioIssue(null);

      const idempotencyKey = getOrCreateIdempotencyKey(documentId);

      const introPromise = depsRef.current.playScript("DEFENSE_STARTING", {}, {
        hooks: {
          onStarted: () => {
            if (mountedRef.current && runIdRef.current === runId) depsRef.current.onIntroStarted();
          },
          onFinished: () => {
            if (mountedRef.current && runIdRef.current === runId) depsRef.current.onIntroEnded();
          },
          onFailed: () => {
            if (mountedRef.current && runIdRef.current === runId) depsRef.current.onIntroEnded();
          },
        },
      });

      try {
        let session = await tutoiaApi.createV2DefenseSession(documentId, idempotencyKey, controller.signal);
        for (let tries = 0; tries < 20 && (!session.activeQuestion || session.state === "PREPARING"); tries += 1) {
          await waitMs(250, controller.signal);
          session = await tutoiaApi.getV2DefenseSession(session.sessionId, controller.signal);
        }
        if (abortRef.current === controller) abortRef.current = null;
        if (!mountedRef.current || runIdRef.current !== runId) return;

        if (!session.activeQuestion) {
          depsRef.current.stopSpeech();
          depsRef.current.onSessionFailed("La sesión aún no tiene preguntas listas. Puedes reintentar en unos segundos.");
          return;
        }

        await introPromise;
        if (!mountedRef.current || runIdRef.current !== runId) return;

        setDefenseSession(session);
        depsRef.current.onSessionReady();
        await narrateActiveQuestion(session, runId);
      } catch (err) {
        if (abortRef.current === controller) abortRef.current = null;
        if (!mountedRef.current || runIdRef.current !== runId) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        depsRef.current.stopSpeech();
        const message =
          err instanceof ApiHttpError
            ? err.detail
            : err instanceof Error
              ? err.message
              : "No fue posible iniciar la sustentación oral en este momento.";
        depsRef.current.onSessionFailed(message);
      }
    },
    [getOrCreateIdempotencyKey, narrateActiveQuestion],
  );

  const replayActiveQuestion = useCallback(() => {
    const current = sessionRef.current;
    if (!current?.activeQuestion || voiceBusyRef.current) return;
    const runId = ++runIdRef.current;
    void narrateActiveQuestion(current, runId);
  }, [narrateActiveQuestion]);

  const clearAudioIssue = useCallback(() => {
    setAudioIssue(null);
  }, []);

  const cancelDefense = useCallback(() => {
    runIdRef.current += 1;
    setBusy(false);
    setAudioIssue(null);
    abortRef.current?.abort();
    abortRef.current = null;
    depsRef.current.stopSpeech();
    depsRef.current.onSessionFailed("Inicio cancelado. Puedes reintentar cuando estés listo.");
  }, [setBusy]);

  const resetDefense = useCallback(() => {
    runIdRef.current += 1;
    setBusy(false);
    setAudioIssue(null);
    abortRef.current?.abort();
    abortRef.current = null;
    keysByDocRef.current.clear();
    setDefenseSession(null);
  }, [setBusy]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      voiceBusyRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  return {
    defenseSession,
    isVoiceBusy,
    audioIssue,
    startDefense,
    replayActiveQuestion,
    clearAudioIssue,
    cancelDefense,
    resetDefense,
  };
}
