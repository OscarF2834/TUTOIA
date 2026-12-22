import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";
import { createHookHarness } from "./run_v2_integration_tests.mjs";

function makeSession(overrides = {}) {
  return {
    sessionId: "sess-v2-1",
    documentId: "doc-1",
    experienceVersion: "v2",
    juryProfile: "ESTANDAR_UTS",
    state: "AURA_SPEAKING",
    currentQuestionIndex: 0,
    totalQuestions: 3,
    maxFollowUpsPerQuestion: 1,
    activeQuestion: {
      index: 0,
      thematicAxis: "PROBLEMA_Y_FUNDAMENTACION",
      questionText: "¿Cuál es el problema central?",
      sourceSection: "Planteamiento",
      isFollowUp: false,
    },
    evaluationCriteria: [],
    customVocabulary: ["TutoIA"],
    idempotentReused: false,
    aiFallbackUsed: false,
    planningModelUsed: "fake",
    createdAt: "2026-12-22T00:00:00Z",
    completedAt: null,
    ...overrides,
  };
}

function makeTurnDto(decision, nextQ, reqQIdx, reqIsFu, idempotent = false) {
  return {
    session_id: "sess-v2-1",
    state: decision === "COMPLETED" ? "COMPLETED" : "AURA_SPEAKING",
    decision,
    current_question_index: nextQ ? nextQ.index : reqQIdx,
    total_questions: 3,
    max_follow_ups_per_question: 1,
    follow_ups_used_on_question: reqIsFu ? 1 : 0,
    active_question: nextQ,
    evaluation_criteria: [],
    evaluated_turn: {
      turn_id: "t-1",
      turn_number: 1,
      question_index: reqQIdx,
      is_follow_up: reqIsFu,
      weighted_score: 4.5,
      criteria: [{ code: "pertinencia", score: 4.5, rationale: "Oculto" }],
      turn_feedback: "Feedback interno no mostrado en 5.3D",
      decision,
    },
    overall_score: decision === "COMPLETED" ? 4.4 : null,
    final_summary: decision === "COMPLETED" ? { verdict: "APROBADO" } : null,
    idempotent_reused: idempotent,
    ai_fallback_used: false,
    evaluation_model_used: "fake-model",
  };
}

export async function runTurnCycleTests(srcRoot, tempDir) {
  const reactStub = path.join(tempDir, "turn-react.mjs");
  fs.writeFileSync(
    reactStub,
    ["useState", "useEffect", "useRef", "useCallback", "useMemo", "useReducer"]
      .map((n) => `export const ${n} = (...a) => globalThis.__TURN_REACT__.${n}(...a);`)
      .join("\n"),
  );
  const bundle = (rel, out) => {
    const outfile = path.join(tempDir, out);
    esbuild.buildSync({
      entryPoints: [path.join(srcRoot, rel)],
      bundle: true,
      platform: "node",
      format: "esm",
      outfile,
      alias: { "@": srcRoot, react: reactStub },
    });
    return pathToFileURL(outfile).href;
  };

  const sm = await import(bundle("domain/states/auraV2StateMachine.ts", "turn-sm.mjs"));
  const api = await import(bundle("infrastructure/api/auraV2TurnApiClient.ts", "turn-api.mjs"));
  const { useAuraV2TurnEvaluation } = await import(
    bundle("presentation/hooks/useAuraV2TurnEvaluation.ts", "turn-hook.mjs")
  );

  // 1) Máquina de estados: EVALUATING_TURN -> analizando, COMPLETED -> finalizado.
  let s = sm.createInitialAuraV2Snapshot();
  s = sm.transitionAuraV2State(s, { type: "REQUEST_WELCOME_SPEECH" });
  s = sm.transitionAuraV2State(s, { type: "CONTINUE" });
  s = sm.transitionAuraV2State(s, { type: "SELECT_DOCUMENT_VALID" });
  s = sm.transitionAuraV2State(s, { type: "START_ANALYSIS" });
  s = sm.transitionAuraV2State(s, { type: "ANALYSIS_SUCCEEDED" });
  s = sm.transitionAuraV2State(s, { type: "ENTER_READY_CONFIRM" });
  s = sm.transitionAuraV2State(s, { type: "CONFIRM_READY" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_SESSION_READY" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_SPEECH_ENDED" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_STARTED" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_COMPLETED" });
  assert.equal(s.stage, "DEFENSE_ANSWER_CAPTURED");

  s = sm.transitionAuraV2State(s, { type: "DEFENSE_TURN_SUBMITTED" });
  assert.equal(s.stage, "DEFENSE_EVALUATING_TURN");
  assert.equal(s.visualState, "analizando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_TURN_FAILED" });
  assert.equal(s.stage, "DEFENSE_ANSWER_CAPTURED");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_TURN_SUBMITTED" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_TURN_ADVANCED" });
  assert.equal(s.stage, "DEFENSE_ACTIVE");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_SPEECH_ENDED" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_STARTED" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_COMPLETED" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_TURN_SUBMITTED" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_TURN_COMPLETED" });
  assert.equal(s.stage, "DEFENSE_COMPLETED");
  assert.equal(s.visualState, "finalizado");

  // 2) Cliente HTTP: omite calificaciones parciales y rechaza payloads inconsistentes.
  const origFetch = globalThis.fetch;
  const fetchCalls = [];
  let nextResponse = null;
  globalThis.fetch = async (url, options = {}) => {
    fetchCalls.push({ url, options });
    return typeof nextResponse === "function" ? nextResponse(url, options) : nextResponse;
  };
  try {
    const q0FollowDto = {
      index: 0,
      thematic_axis: "PROBLEMA_Y_FUNDAMENTACION",
      question_text: "¿Puedes precisar el indicador?",
      source_section: "Planteamiento",
      is_follow_up: true,
    };
    nextResponse = Response.json(makeTurnDto("FOLLOW_UP", q0FollowDto, 0, false));
    const parsed = await api.requestV2SubmitTurn({
      sessionId: "sess-v2-1",
      questionIndex: 0,
      isFollowUp: false,
      transcriptText: "Respuesta de prueba suficientemente completa.",
      idempotencyKey: "idem-1",
    });
    assert.equal(parsed.decision, "FOLLOW_UP");
    assert.equal(parsed.activeQuestion.isFollowUp, true);
    assert.equal("overallScore" in parsed, false);
    assert.equal("evaluatedTurn" in parsed, false);
    assert.equal(fetchCalls[0].options.headers["Idempotency-Key"], "idem-1");

    // Payload inconsistente: FOLLOW_UP con is_follow_up=false debe rechazarse.
    nextResponse = Response.json(
      makeTurnDto("FOLLOW_UP", { ...q0FollowDto, is_follow_up: false }, 0, false),
    );
    await assert.rejects(
      () =>
        api.requestV2SubmitTurn({
          sessionId: "sess-v2-1",
          questionIndex: 0,
          isFollowUp: false,
          transcriptText: "Respuesta válida.",
          idempotencyKey: "idem-bad",
        }),
      (err) => err.code === "TURN_INCONSISTENT_RESPONSE",
    );

    // 3) Hook ciclo completo: FOLLOW_UP -> 502 + reintento misma clave -> duplicado -> 409 reconciliado -> COMPLETED.
    fetchCalls.length = 0;
    let session = makeSession();
    let clip = { playbackUrl: "blob:q0-main", filename: "a.webm", blob: new Blob(["a"]) };
    let transcript = "Explicamos el problema y los objetivos del F-DC-125.";
    const events = [];
    const speechPrompts = [];

    const hook = createHookHarness((reactMock) => {
      globalThis.__TURN_REACT__ = reactMock;
      return useAuraV2TurnEvaluation({
        session,
        clip,
        transcript,
        canSubmitNow: () => true,
        onSubmitted: () => events.push("submitted"),
        onFailed: () => events.push("failed"),
        onConfirmed: (next) => {
          events.push(next.state === "COMPLETED" ? "completed" : `confirmed:${next.currentQuestionIndex}:${next.activeQuestion?.isFollowUp}`);
          session = next;
          clip = null;
          transcript = null;
          if (next.activeQuestion) speechPrompts.push(next.activeQuestion.questionText);
        },
        onSessionLost: (reason) => events.push(`lost:${reason}`),
      });
    });

    // 3a) Q0 main -> FOLLOW_UP + bloqueo de doble clic concurrente.
    let resolvePending;
    nextResponse = () => new Promise((resolve) => { resolvePending = resolve; });
    const p1 = hook.render().submit();
    await hook.render().submit(); // duplicado ignorado
    assert.equal(fetchCalls.length, 1, "No debe enviar solicitudes duplicadas");
    assert.equal(hook.render().status, "submitting");
    resolvePending(Response.json(makeTurnDto("FOLLOW_UP", q0FollowDto, 0, false)));
    await p1;
    assert.equal(session.activeQuestion.isFollowUp, true);
    assert.equal(clip, null, "Debe limpiar captura al confirmar FOLLOW_UP");
    assert.equal(speechPrompts[0], "¿Puedes precisar el indicador?");

    // 3b) Q0 follow-up -> 502 conserva clip/transcript y reintenta con MISMA Idempotency-Key -> Q1.
    clip = { playbackUrl: "blob:q0-fu", filename: "b.webm", blob: new Blob(["b"]) };
    transcript = "El indicador principal fue 94% sobre treinta documentos.";
    const q1Dto = {
      index: 1,
      thematic_axis: "METODOLOGIA_Y_DESARROLLO",
      question_text: "¿Cómo estructuraron la metodología?",
      source_section: "Metodología",
      is_follow_up: false,
    };
    nextResponse = Response.json({ detail: "Proveedor temporalmente caído" }, { status: 502 });
    await hook.render().submit();
    const firstKey = fetchCalls[1].options.headers["Idempotency-Key"];
    assert.equal(hook.render().status, "error");
    assert.notEqual(clip, null, "Ante 502 conserva audio y transcripción");

    nextResponse = Response.json(makeTurnDto("NEXT_QUESTION", q1Dto, 0, true));
    await hook.render().submit();
    const retryKey = fetchCalls[2].options.headers["Idempotency-Key"];
    assert.equal(retryKey, firstKey, "El reintento debe usar exactamente la misma clave de idempotencia");
    assert.equal(session.currentQuestionIndex, 1);
    assert.equal(session.activeQuestion.isFollowUp, false);

    // 3c) Q1 -> 409 conflicto reconciliado vía GET /sessions/{id} hacia Q2.
    clip = { playbackUrl: "blob:q1-main", filename: "c.webm", blob: new Blob(["c"]) };
    transcript = "Aplicamos arquitectura limpia y pruebas automatizadas.";
    const q2Dto = {
      index: 2,
      thematic_axis: "RESULTADOS_Y_VALIDACION",
      question_text: "¿Cómo validaron los resultados?",
      source_section: "Resultados",
      is_follow_up: false,
    };
    let step409 = 0;
    nextResponse = (url) => {
      step409 += 1;
      if (step409 === 1) return Response.json({ detail: "Turno ya avanzó" }, { status: 409 });
      if (url.endsWith("/sessions/sess-v2-1")) {
        return Response.json({
          session_id: "sess-v2-1", document_id: "doc-1", experience_version: "v2",
          jury_profile: "ESTANDAR_UTS", state: "AURA_SPEAKING", current_question_index: 2,
          total_questions: 3, max_follow_ups_per_question: 1, active_question: q2Dto,
          evaluation_criteria: [], custom_vocabulary: [], idempotent_reused: false,
          ai_fallback_used: false, planning_model_used: "fake",
          created_at: "2026-12-22T00:00:00Z", completed_at: null,
        });
      }
      return Response.json({ detail: "Turno ya registrado por otro cliente" }, { status: 409 });
    };
    await hook.render().submit();
    assert.equal(session.currentQuestionIndex, 2);
    assert.equal(clip, null, "Al reconciliar 409 limpia la captura obsoleta");
    assert.ok(hook.render().notice, "Debe informar sincronización tras 409");

    // 3d) Q2 -> COMPLETED (sin locución final ni notas parciales).
    clip = { playbackUrl: "blob:q2-main", filename: "d.webm", blob: new Blob(["d"]) };
    transcript = "Validamos con treinta proyectos piloto en la facultad.";
    const promptCountBeforeDone = speechPrompts.length;
    nextResponse = Response.json(makeTurnDto("COMPLETED", null, 2, false));
    await hook.render().submit();
    assert.equal(session.state, "COMPLETED");
    assert.equal(session.activeQuestion, null);
    assert.equal(clip, null);
    assert.equal(speechPrompts.length, promptCountBeforeDone, "COMPLETED no dispara TTS final en 5.3D");
    assert.ok(events.includes("completed"));

    hook.unmount();
    console.log("[PASS] Ciclo de turnos V2 (5.3D): FOLLOW_UP, 502+reintento idempotente, duplicados, 409 reconciliado y COMPLETED");
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.__TURN_REACT__;
  }
}
