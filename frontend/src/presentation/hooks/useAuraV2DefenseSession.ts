import { useCallback, useEffect, useRef, useState } from "react";
import type { AuraV2DefenseSession, AuraV2ScriptId } from "@/domain/models/auraV2";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import {
  generateStableKey,
  resolveNarrationFailure,
  waitMs,
} from "@/presentation/utils/auraV2DefenseSessionUtils";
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
  readonly onSessionCompleted: (session: AuraV2DefenseSession) => void;
  readonly onSessionFailed: (reason: string) => void;
  readonly onQuestionSpeechStarted: () => void;
  readonly onQuestionSpeechEnded: () => void;
  readonly onQuestionAudioUnavailable: (reason: string) => void;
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
        const failure = resolveNarrationFailure(err);
        if (failure.kind === "session") {
          depsRef.current.onSessionFailed(failure.message);
          return;
        }
        setAudioIssue("failed");
        depsRef.current.onQuestionAudioUnavailable(failure.message);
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
        for (
          let tries = 0;
          tries < 20 && (session.state === "PREPARING" || (!session.activeQuestion && session.state !== "COMPLETED"));
          tries += 1
        ) {
          await waitMs(250, controller.signal);
          session = await tutoiaApi.getV2DefenseSession(session.sessionId, controller.signal);
        }
        if (abortRef.current === controller) abortRef.current = null;
        if (!mountedRef.current || runIdRef.current !== runId) return;

        if (session.state === "COMPLETED") {
          depsRef.current.stopSpeech();
          sessionRef.current = session;
          setDefenseSession(session);
          setAudioIssue(null);
          depsRef.current.onSessionCompleted(session);
          return;
        }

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

  /** Adopta la sesión confirmada por el backend y narra su nueva pregunta activa. */
  const advanceSession = useCallback(
    (next: AuraV2DefenseSession) => {
      const runId = ++runIdRef.current;
      sessionRef.current = next;
      setDefenseSession(next);
      setAudioIssue(null);
      void narrateActiveQuestion(next, runId);
    },
    [narrateActiveQuestion],
  );

  /** Adopta una sesión finalizada: detiene cualquier locución y no narra nada más. */
  const finishSession = useCallback(
    (next: AuraV2DefenseSession) => {
      runIdRef.current += 1;
      setBusy(false);
      setAudioIssue(null);
      depsRef.current.stopSpeech();
      sessionRef.current = next;
      setDefenseSession(next);
    },
    [setBusy],
  );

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
    advanceSession,
    finishSession,
    cancelDefense,
    resetDefense,
  };
}
