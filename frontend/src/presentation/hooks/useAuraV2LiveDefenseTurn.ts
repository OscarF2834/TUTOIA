import { useCallback, useEffect, useRef, useState } from "react";
import type { AuraV2DefenseSession, AuraV2TurnRequest } from "@/domain/models/auraV2";
import {
  appendDefenseAnswerSegment,
  classifyDefenseUtterance,
  countAnalyzableWords,
  shouldPromptOralSubmitConfirmation,
  type LiveDefenseTurnPhase,
} from "@/domain/rules/auraV2LiveDefenseRules";
import {
  applyTurnResultToSession,
  classifyTurnFailure,
  isSameActivePrompt,
  pickMostAdvancedSession,
  TURN_MESSAGES,
} from "@/domain/rules/auraV2TurnRules";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import { buildTurnIdempotencyKey } from "@/presentation/utils/auraV2DefenseSessionUtils";

const TURN_TIMEOUT_MS = 120_000;
const MIN_WORDS = 4;

export interface UseAuraV2LiveDefenseTurnDeps {
  readonly session: AuraV2DefenseSession | null;
  readonly isCompletedStage: boolean;
  readonly onBeforeSubmit: (sessionId: string) => void;
  readonly onSubmitted: () => void;
  readonly onFailed: () => void;
  readonly onConfirmed: (next: AuraV2DefenseSession) => void;
  readonly onSessionLost: (reason: string) => void;
}

/**
 * Acumula la respuesta oral del estudiante por pregunta durante AURA Live nativo,
 * distingue aclaraciones/repeticiones/pausas y delega la evaluación real a
 * SubmitV2DefenseTurnUseCase con idempotencia estable y conservación ante desconexiones.
 */
export function useAuraV2LiveDefenseTurn(deps: UseAuraV2LiveDefenseTurnDeps) {
  const active = deps.session?.activeQuestion ?? null;
  const promptKey =
    deps.session && active && !deps.isCompletedStage && deps.session.state !== "COMPLETED"
      ? `${deps.session.sessionId}|${active.index}|${active.isFollowUp}`
      : null;

  const [accumulatedAnswer, setAccumulatedAnswer] = useState("");
  const [segmentsCount, setSegmentsCount] = useState(0);
  const [phase, setPhase] = useState<LiveDefenseTurnPhase>("LISTENING");
  const [notice, setNotice] = useState<string | null>(null);

  const depsRef = useRef(deps);
  depsRef.current = deps;
  const promptKeyRef = useRef<string | null>(promptKey);
  const accumulatedRef = useRef("");
  const segmentsRef = useRef(0);
  const phaseRef = useRef<LiveDefenseTurnPhase>("LISTENING");
  const idempotencyRef = useRef<{ promptKey: string; text: string; key: string } | null>(null);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const mountedRef = useRef(true);

  const setAccumulatedSafe = useCallback((text: string) => {
    accumulatedRef.current = text;
    if (mountedRef.current) setAccumulatedAnswer(text);
  }, []);

  const setSegmentsSafe = useCallback((count: number) => {
    segmentsRef.current = count;
    if (mountedRef.current) setSegmentsCount(count);
  }, []);

  const setPhaseSafe = useCallback((next: LiveDefenseTurnPhase) => {
    phaseRef.current = next;
    if (mountedRef.current) setPhase(next);
  }, []);

  const setNoticeSafe = useCallback((msg: string | null) => {
    if (mountedRef.current) setNotice(msg);
  }, []);

  // Solo reiniciar el borrador cuando cambia efectivamente la pregunta o contrapregunta activa.
  // Si Live se desconecta, pausa o expira (180s), el borrador y la clave de idempotencia se conservan.
  useEffect(() => {
    if (promptKeyRef.current === promptKey) return;
    promptKeyRef.current = promptKey;
    runIdRef.current += 1;
    busyRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    idempotencyRef.current = null;
    setAccumulatedSafe("");
    setSegmentsSafe(0);
    setPhaseSafe("LISTENING");
    setNoticeSafe(null);
  }, [promptKey, setAccumulatedSafe, setNoticeSafe, setPhaseSafe, setSegmentsSafe]);

  const stableKeyFor = useCallback((key: string, text: string, session: AuraV2DefenseSession) => {
    const existing = idempotencyRef.current;
    if (existing && existing.promptKey === key && existing.text === text) {
      return existing.key;
    }
    const q = session.activeQuestion;
    const created = buildTurnIdempotencyKey(session.sessionId, q?.index ?? 0, q?.isFollowUp ?? false);
    idempotencyRef.current = { promptKey: key, text, key: created };
    return created;
  }, []);

  const submitAccumulatedAnswer = useCallback(async () => {
    const d = depsRef.current;
    const session = d.session;
    const currentKey = promptKeyRef.current;
    const question = session?.activeQuestion ?? null;
    const transcript = accumulatedRef.current.trim();

    if (!session || !question || !currentKey) return;
    if (busyRef.current) return;

    const words = countAnalyzableWords(transcript);
    if (words < MIN_WORDS) {
      setNoticeSafe(
        `Tu respuesta aún es muy breve (${words} de ${MIN_WORDS} palabras mínimas). Sigue explicando tu idea o pulsa «Finalizar respuesta» cuando completes.`,
      );
      setPhaseSafe("LISTENING");
      return;
    }

    busyRef.current = true;
    const runId = ++runIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, TURN_TIMEOUT_MS);

    const request: AuraV2TurnRequest = {
      sessionId: session.sessionId,
      questionIndex: question.index,
      isFollowUp: question.isFollowUp,
      transcriptText: transcript,
      idempotencyKey: stableKeyFor(currentKey, transcript, session),
    };

    const isStale = () => runIdRef.current !== runId;
    const isCancelled = () => controller.signal.aborted && !timedOut;

    const fail = (nextPhase: "ERROR" | "REJECTED", message: string) => {
      setPhaseSafe(nextPhase);
      setNoticeSafe(message);
      depsRef.current.onFailed();
    };

    const confirm = (next: AuraV2DefenseSession, reconciled: boolean) => {
      setPhaseSafe("REGISTERED");
      setNoticeSafe(reconciled ? TURN_MESSAGES.reconciled : "Respuesta registrada.");
      setAccumulatedSafe("");
      setSegmentsSafe(0);
      idempotencyRef.current = null;
      depsRef.current.onConfirmed(next);
    };

    const handleFailure = (error: unknown) => {
      const kind = timedOut ? "retry" : classifyTurnFailure(error);
      if (kind === "fatal") {
        depsRef.current.onSessionLost(TURN_MESSAGES.fatal);
      } else if (kind === "rejected") {
        const detail = error instanceof ApiHttpError && error.status === 422 ? error.detail : "";
        fail("REJECTED", detail || TURN_MESSAGES.rejected);
      } else {
        fail(
          "ERROR",
          "No fue posible evaluar tu respuesta en este momento. Tu respuesta quedó conservada; puedes reintentar.",
        );
      }
    };

    const reconcile = async () => {
      let fresh: AuraV2DefenseSession;
      try {
        fresh = await tutoiaApi.getV2DefenseSession(session.sessionId, controller.signal);
      } catch (error) {
        if (isStale() || isCancelled()) return;
        handleFailure(error);
        return;
      }
      if (isStale()) return;
      if (isSameActivePrompt(fresh, request)) {
        fail("ERROR", TURN_MESSAGES.busy);
        return;
      }
      try {
        const confirmed = await tutoiaApi.submitV2Turn(request, controller.signal);
        if (isStale()) return;
        const fromTurn = applyTurnResultToSession(session, confirmed);
        const winning = pickMostAdvancedSession(fresh, fromTurn);
        confirm(winning, winning === fresh && fresh !== fromTurn);
      } catch (error) {
        if (isStale() || isCancelled()) return;
        if (classifyTurnFailure(error) !== "reconcile") {
          handleFailure(error);
        } else if (fresh.state !== "COMPLETED" && !fresh.activeQuestion) {
          fail("ERROR", TURN_MESSAGES.busy);
        } else {
          confirm(fresh, true);
        }
      }
    };

    setPhaseSafe("EVALUATING");
    setNoticeSafe("Procesando tu respuesta académica…");
    d.onBeforeSubmit(session.sessionId);
    d.onSubmitted();

    try {
      const turn = await tutoiaApi.submitV2Turn(request, controller.signal);
      if (isStale()) return;
      const fromTurn = applyTurnResultToSession(session, turn);
      const winning = pickMostAdvancedSession(session, fromTurn);
      confirm(winning, winning === session && turn.idempotentReused);
    } catch (error) {
      if (isStale() || isCancelled()) return;
      if (!timedOut && classifyTurnFailure(error) === "reconcile") await reconcile();
      else handleFailure(error);
    } finally {
      clearTimeout(timer);
      if (abortRef.current === controller) abortRef.current = null;
      if (!isStale()) busyRef.current = false;
    }
  }, [setAccumulatedSafe, setNoticeSafe, setPhaseSafe, setSegmentsSafe, stableKeyFor]);

  const handleUserUtterance = useCallback(
    (transcript: string) => {
      const d = depsRef.current;
      if (!d.session?.activeQuestion || d.isCompletedStage) return;
      if (phaseRef.current === "EVALUATING" || busyRef.current) return;

      const currentAccum = accumulatedRef.current;
      const classified = classifyDefenseUtterance(transcript, {
        awaitingSubmitConfirm: phaseRef.current === "AWAITING_SUBMIT_CONFIRM",
        hasAccumulatedAnswer: countAnalyzableWords(currentAccum) >= MIN_WORDS,
      });

      if (classified.kind === "REPEAT" || classified.kind === "CLARIFICATION") {
        return;
      }

      if (classified.kind === "PAUSE_FILLER") {
        if (classified.substantiveText) {
          const nextText = appendDefenseAnswerSegment(currentAccum, classified.substantiveText);
          setAccumulatedSafe(nextText);
        }
        return;
      }

      if (classified.kind === "MORE_TIME") {
        if (phaseRef.current === "AWAITING_SUBMIT_CONFIRM" || phaseRef.current === "ERROR") {
          setPhaseSafe("LISTENING");
          setNoticeSafe("Sin problema, continúa cuando estés listo.");
        }
        return;
      }

      if (classified.kind === "CONFIRM_SUBMIT") {
        void submitAccumulatedAnswer();
        return;
      }

      if (classified.kind === "FINISH_ANSWER") {
        if (classified.substantiveText) {
          const merged = appendDefenseAnswerSegment(currentAccum, classified.substantiveText);
          setAccumulatedSafe(merged);
          setSegmentsSafe(segmentsRef.current + 1);
        }
        void submitAccumulatedAnswer();
        return;
      }

      // classified.kind === "ANSWER"
      const merged = appendDefenseAnswerSegment(currentAccum, classified.substantiveText);
      const nextSegments = segmentsRef.current + 1;
      setAccumulatedSafe(merged);
      setSegmentsSafe(nextSegments);

      if (phaseRef.current === "ERROR" || phaseRef.current === "REJECTED") {
        setPhaseSafe("LISTENING");
        setNoticeSafe(null);
      }

      if (shouldPromptOralSubmitConfirmation(merged, nextSegments)) {
        setPhaseSafe("AWAITING_SUBMIT_CONFIRM");
        setNoticeSafe(
          "¿Deseas agregar algo más o registramos tu respuesta? Di «Sí» o pulsa «Finalizar respuesta».",
        );
      } else if (phaseRef.current === "REGISTERED") {
        setPhaseSafe("LISTENING");
      }
    },
    [setAccumulatedSafe, setNoticeSafe, setPhaseSafe, setSegmentsSafe, submitAccumulatedAnswer],
  );

  const clearDraft = useCallback(() => {
    if (busyRef.current) return;
    idempotencyRef.current = null;
    setAccumulatedSafe("");
    setSegmentsSafe(0);
    setPhaseSafe("LISTENING");
    setNoticeSafe(null);
  }, [setAccumulatedSafe, setNoticeSafe, setPhaseSafe, setSegmentsSafe]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      busyRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const wordCount = countAnalyzableWords(accumulatedAnswer);
  return {
    accumulatedAnswer,
    segmentsCount,
    wordCount,
    phase,
    notice,
    isEvaluating: phase === "EVALUATING",
    hasPendingAnswer: wordCount > 0,
    canFinalize:
      Boolean(promptKey) &&
      wordCount >= MIN_WORDS &&
      phase !== "EVALUATING",
    handleUserUtterance,
    finalizeAnswer: () => {
      void submitAccumulatedAnswer();
    },
    clearDraft,
  };
}

export type AuraV2LiveDefenseTurnState = ReturnType<typeof useAuraV2LiveDefenseTurn>;
