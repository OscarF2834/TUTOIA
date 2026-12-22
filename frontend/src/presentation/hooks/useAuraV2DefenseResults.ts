import { useCallback, useEffect, useRef, useState } from "react";
import type { AuraV2DefenseResults, AuraV2DefenseSession } from "@/domain/models/auraV2";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import type { PlayScriptHooks } from "@/presentation/hooks/useAuraV2VoicePlayback";

export type DefenseResultsStatus = "idle" | "loading" | "ready" | "error";
export type ClosingAudioIssue = "blocked" | "failed" | null;

export interface UseAuraV2DefenseResultsDeps {
  readonly session: AuraV2DefenseSession | null;
  readonly isCompletedStage: boolean;
  readonly playClosingSpeech: (
    sessionId: string,
    fallbackText: string,
    hooks?: PlayScriptHooks,
  ) => Promise<string>;
  readonly stopSpeech: () => void;
  readonly onClosingSpeechStarted: () => void;
  readonly onClosingSpeechEnded: () => void;
}

function resolveResultsError(err: unknown): string {
  if (err instanceof ApiHttpError) {
    if (err.status === 404) return "La sesión finalizada ya no está disponible.";
    if (err.status === 409) return "La sustentación aún está consolidando sus resultados. Reintenta en unos segundos.";
    if (err.detail.trim()) return err.detail;
  }
  return "No fue posible consultar los resultados finales. Puedes reintentar sin perder tu sustentación.";
}

/**
 * Carga en solo lectura los resultados finales de una sesión V2 completada y reproduce
 * automáticamente una sola vez el mensaje de cierre persistido.
 */
export function useAuraV2DefenseResults(deps: UseAuraV2DefenseResultsDeps) {
  const [status, setStatus] = useState<DefenseResultsStatus>("idle");
  const [results, setResults] = useState<AuraV2DefenseResults | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSpeakingClosing, setIsSpeakingClosing] = useState(false);
  const [closingAudioIssue, setClosingAudioIssue] = useState<ClosingAudioIssue>(null);
  const [closingAudioNotice, setClosingAudioNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const loadedSessionIdRef = useRef<string | null>(null);
  const autoSpokenSessionIdRef = useRef<string | null>(null);
  const speakingRef = useRef(false);
  const resultsRef = useRef<AuraV2DefenseResults | null>(null);
  resultsRef.current = results;
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const setSpeaking = useCallback((active: boolean) => {
    speakingRef.current = active;
    if (mountedRef.current) setIsSpeakingClosing(active);
  }, []);

  const speakClosing = useCallback(
    async (sessionId: string, closingText: string, expectedRunId: number) => {
      if (!closingText.trim() || speakingRef.current) return;
      setSpeaking(true);
      setClosingAudioIssue(null);
      setClosingAudioNotice(null);
      try {
        const outcome = await depsRef.current.playClosingSpeech(sessionId, closingText, {
          onStarted: () => {
            if (mountedRef.current && runIdRef.current === expectedRunId) {
              depsRef.current.onClosingSpeechStarted();
            }
          },
          onFinished: () => {
            if (mountedRef.current && runIdRef.current === expectedRunId) {
              depsRef.current.onClosingSpeechEnded();
            }
          },
          onFailed: () => {
            if (mountedRef.current && runIdRef.current === expectedRunId) {
              depsRef.current.onClosingSpeechEnded();
            }
          },
        });
        if (!mountedRef.current || runIdRef.current !== expectedRunId) return;
        if (outcome === "blocked") {
          setClosingAudioIssue("blocked");
          setClosingAudioNotice("El navegador bloqueó el audio automático. Pulsa «Escuchar cierre» o continúa leyendo.");
        } else if (outcome === "failed") {
          setClosingAudioIssue("failed");
          setClosingAudioNotice("No fue posible reproducir el audio de cierre. Puedes reintentar o continuar leyendo.");
        }
      } catch (err) {
        if (!mountedRef.current || runIdRef.current !== expectedRunId) return;
        setClosingAudioIssue("failed");
        const statusCode =
          err instanceof ApiHttpError
            ? err.status
            : typeof err === "object" && err !== null && "status" in err
              ? (err as { status?: unknown }).status
              : null;
        setClosingAudioNotice(
          statusCode === 429
            ? "Se alcanzó el límite temporal de síntesis de voz. Puedes leer los resultados y reintentar luego."
            : "No fue posible reproducir el audio de cierre. Puedes reintentar o continuar leyendo.",
        );
      } finally {
        if (runIdRef.current === expectedRunId) {
          setSpeaking(false);
          depsRef.current.onClosingSpeechEnded();
        }
      }
    },
    [setSpeaking],
  );

  const loadResults = useCallback(
    async (sessionId: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const runId = ++runIdRef.current;
      loadedSessionIdRef.current = sessionId;
      setStatus("loading");
      setErrorMessage(null);
      setClosingAudioIssue(null);
      setClosingAudioNotice(null);
      try {
        const data = await tutoiaApi.getV2DefenseResults(sessionId, controller.signal);
        if (abortRef.current === controller) abortRef.current = null;
        if (!mountedRef.current || runIdRef.current !== runId) return;
        resultsRef.current = data;
        setResults(data);
        setStatus("ready");
        if (autoSpokenSessionIdRef.current !== sessionId) {
          autoSpokenSessionIdRef.current = sessionId;
          await speakClosing(sessionId, data.closingMessage, runId);
        }
      } catch (err) {
        if (abortRef.current === controller) abortRef.current = null;
        if (!mountedRef.current || runIdRef.current !== runId) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        loadedSessionIdRef.current = null;
        setStatus("error");
        setErrorMessage(resolveResultsError(err));
      }
    },
    [speakClosing],
  );

  const sessionId = deps.session?.sessionId ?? null;
  useEffect(() => {
    if (!deps.isCompletedStage || !sessionId) return;
    if (loadedSessionIdRef.current === sessionId) return;
    void loadResults(sessionId);
  }, [deps.isCompletedStage, sessionId, loadResults]);

  const retryLoad = useCallback(() => {
    const id = depsRef.current.session?.sessionId;
    if (!id) return;
    loadedSessionIdRef.current = null;
    void loadResults(id);
  }, [loadResults]);

  const replayClosingSpeech = useCallback(() => {
    const data = resultsRef.current;
    if (!data || speakingRef.current) return;
    const runId = ++runIdRef.current;
    void speakClosing(data.sessionId, data.closingMessage, runId);
  }, [speakClosing]);

  const dismissAudioIssue = useCallback(() => {
    setClosingAudioIssue(null);
    setClosingAudioNotice(null);
  }, []);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    loadedSessionIdRef.current = null;
    autoSpokenSessionIdRef.current = null;
    setSpeaking(false);
    resultsRef.current = null;
    setResults(null);
    setStatus("idle");
    setErrorMessage(null);
    setClosingAudioIssue(null);
    setClosingAudioNotice(null);
  }, [setSpeaking]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      speakingRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  return {
    status,
    results,
    errorMessage,
    isSpeakingClosing,
    closingAudioIssue,
    closingAudioNotice,
    retryLoad,
    replayClosingSpeech,
    dismissAudioIssue,
    reset,
  };
}

export type AuraV2DefenseResultsState = ReturnType<typeof useAuraV2DefenseResults>;
