import { useCallback, useEffect, useRef, useState } from "react";
import type { AuraV2DefenseSession, AuraV2TurnRequest } from "@/domain/models/auraV2";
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
import type { OralCapturedClip } from "./useAuraV2OralCapture";

const TURN_TIMEOUT_MS = 120_000;

export type AuraV2TurnStatus = "idle" | "submitting" | "error" | "rejected";
type TurnValue = { status: AuraV2TurnStatus; message: string | null };

export interface UseAuraV2TurnEvaluationDeps {
  readonly session: AuraV2DefenseSession | null;
  readonly clip: OralCapturedClip | null;
  /** Transcripción ya validada por el backend; el audio nunca se vuelve a procesar aquí. */
  readonly transcript: string | null;
  readonly canSubmitNow: () => boolean;
  readonly onSubmitted: () => void;
  readonly onFailed: () => void;
  /** Sesión confirmada o reconciliada por el backend (puede estar COMPLETED). */
  readonly onConfirmed: (next: AuraV2DefenseSession) => void;
  readonly onSessionLost: (reason: string) => void;
}

/**
 * Evalúa el turno de la respuesta actual: una sola solicitud en vuelo, clave de idempotencia
 * estable por respuesta, reintento con la misma clave y reconciliación ante 409 o respuestas tardías.
 */
export function useAuraV2TurnEvaluation(deps: UseAuraV2TurnEvaluationDeps) {
  const question = deps.session?.activeQuestion ?? null;
  const answerKey =
    deps.session && question && deps.clip && deps.transcript
      ? [deps.session.sessionId, question.index, question.isFollowUp, deps.clip.playbackUrl].join("|")
      : null;
  const [result, setResult] = useState<{ key: string; value: TurnValue } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const value: TurnValue = result?.key === answerKey ? result.value : { status: "idle", message: null };

  const depsRef = useRef(deps);
  depsRef.current = deps;
  const answerKeyRef = useRef(answerKey);
  answerKeyRef.current = answerKey;
  const idempotencyRef = useRef<{ answerKey: string; key: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const busyRef = useRef(false);
  const statusRef = useRef<AuraV2TurnStatus>("idle");
  statusRef.current = value.status;

  const stableKeyFor = useCallback((key: string, session: AuraV2DefenseSession): string => {
    if (idempotencyRef.current?.answerKey === key) return idempotencyRef.current.key;
    const active = session.activeQuestion;
    const created = buildTurnIdempotencyKey(session.sessionId, active?.index ?? 0, active?.isFollowUp ?? false);
    idempotencyRef.current = { answerKey: key, key: created };
    return created;
  }, []);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    busyRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    idempotencyRef.current = null;
    setResult(null);
    setNotice(null);
  }, []);

  const submit = useCallback(async () => {
    const d = depsRef.current;
    const session = d.session;
    const key = answerKeyRef.current;
    const active = session?.activeQuestion ?? null;
    if (!session || !active || !d.clip || !d.transcript || !key) return;
    if (busyRef.current || statusRef.current === "rejected" || !d.canSubmitNow()) return;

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
      questionIndex: active.index,
      isFollowUp: active.isFollowUp,
      transcriptText: d.transcript,
      idempotencyKey: stableKeyFor(key, session),
    };
    const isStale = () => runIdRef.current !== runId;
    const isCancelled = () => controller.signal.aborted && !timedOut;

    const fail = (status: "error" | "rejected", message: string) => {
      setResult({ key, value: { status, message } });
      depsRef.current.onFailed();
    };
    const confirm = (next: AuraV2DefenseSession, reconciled: boolean) => {
      setNotice(reconciled ? TURN_MESSAGES.reconciled : null);
      depsRef.current.onConfirmed(next);
    };
    const failure = (error: unknown) => {
      const kind = timedOut ? "retry" : classifyTurnFailure(error);
      if (kind === "fatal") {
        depsRef.current.onSessionLost(TURN_MESSAGES.fatal);
      } else if (kind === "rejected") {
        const detail = error instanceof ApiHttpError && error.status === 422 ? error.detail : "";
        fail("rejected", detail || TURN_MESSAGES.rejected);
      } else {
        fail("error", TURN_MESSAGES.retry);
      }
    };

    const reconcile = async () => {
      let fresh: AuraV2DefenseSession;
      try {
        fresh = await tutoiaApi.getV2DefenseSession(session.sessionId, controller.signal);
      } catch (error) {
        if (isStale() || isCancelled()) return;
        failure(error);
        return;
      }
      if (isStale()) return;
      if (isSameActivePrompt(fresh, request)) {
        fail("error", TURN_MESSAGES.busy);
        return;
      }
      try {
        // La sesión avanzó: si el turno fue el nuestro, la misma clave devuelve su resultado.
        const confirmed = await tutoiaApi.submitV2Turn(request, controller.signal);
        if (isStale()) return;
        const fromTurn = applyTurnResultToSession(session, confirmed);
        const winning = pickMostAdvancedSession(fresh, fromTurn);
        confirm(winning, winning === fresh && fresh !== fromTurn);
      } catch (error) {
        if (isStale() || isCancelled()) return;
        if (classifyTurnFailure(error) !== "reconcile") {
          failure(error);
        } else if (fresh.state !== "COMPLETED" && !fresh.activeQuestion) {
          fail("error", TURN_MESSAGES.busy);
        } else {
          confirm(fresh, true);
        }
      }
    };

    setNotice(null);
    setResult({ key, value: { status: "submitting", message: null } });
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
      else failure(error);
    } finally {
      clearTimeout(timer);
      if (abortRef.current === controller) abortRef.current = null;
      if (!isStale()) busyRef.current = false;
    }
  }, [stableKeyFor]);

  useEffect(
    () => () => {
      runIdRef.current += 1;
      busyRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [],
  );

  return {
    status: value.status,
    message: value.message,
    notice,
    isBusy: value.status === "submitting",
    canSubmit: Boolean(answerKey) && (value.status === "idle" || value.status === "error"),
    submit,
    reset,
  };
}

export type AuraV2TurnEvaluation = ReturnType<typeof useAuraV2TurnEvaluation>;
