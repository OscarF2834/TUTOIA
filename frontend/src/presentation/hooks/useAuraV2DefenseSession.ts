import { useCallback, useEffect, useRef, useState } from "react";
import type { AuraV2DefenseSession, AuraV2ScriptId } from "@/domain/models/auraV2";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import type { PlayScriptHooks } from "@/presentation/hooks/useAuraV2VoicePlayback";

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

  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const keysByDocRef = useRef<Map<string, string>>(new Map());
  const sessionRef = useRef<AuraV2DefenseSession | null>(null);
  sessionRef.current = defenseSession;
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const getOrCreateIdempotencyKey = useCallback((documentId: string): string => {
    const existing = keysByDocRef.current.get(documentId);
    if (existing) return existing;
    const created = generateStableKey(documentId);
    keysByDocRef.current.set(documentId, created);
    return created;
  }, []);

  const narrateActiveQuestion = useCallback(async (session: AuraV2DefenseSession, expectedRunId: number) => {
    const activeQ = session.activeQuestion;
    if (!activeQ) return;
    const outcome = await depsRef.current.playSessionSpeech(session.sessionId, activeQ.questionText, {
      onStarted: () => {
        if (mountedRef.current && runIdRef.current === expectedRunId) {
          depsRef.current.onQuestionSpeechStarted();
        }
      },
    });
    if (!mountedRef.current || runIdRef.current !== expectedRunId) return;
    if (outcome !== "cancelled") {
      depsRef.current.onQuestionSpeechEnded();
    }
  }, []);

  const startDefense = useCallback(
    async (documentId: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const runId = ++runIdRef.current;

      const idempotencyKey = getOrCreateIdempotencyKey(documentId);

      // Reproducir DEFENSE_STARTING en paralelo con la creación de la sesión (sin solapar con Pregunta 1).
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

        // Esperar a que termine DEFENSE_STARTING antes de narrar Pregunta 1 (cero solapamiento).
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
    if (!current?.activeQuestion) return;
    const runId = ++runIdRef.current;
    void narrateActiveQuestion(current, runId);
  }, [narrateActiveQuestion]);

  const cancelDefense = useCallback(() => {
    runIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    depsRef.current.stopSpeech();
    depsRef.current.onSessionFailed("Inicio cancelado. Puedes reintentar cuando estés listo.");
  }, []);

  const resetDefense = useCallback(() => {
    runIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    keysByDocRef.current.clear();
    setDefenseSession(null);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  return {
    defenseSession,
    startDefense,
    replayActiveQuestion,
    cancelDefense,
    resetDefense,
  };
}
