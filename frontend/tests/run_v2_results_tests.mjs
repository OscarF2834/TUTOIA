import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";
import { createHookHarness } from "./run_v2_integration_tests.mjs";

function makeResultsDto(verdict, overallScore, sessionId = "sess-res-1") {
  return {
    session_id: sessionId,
    document_id: "doc-1",
    state: "COMPLETED",
    jury_profile: "ESTANDAR_UTS",
    total_questions: 3,
    total_turns_evaluated: 4,
    overall_score: overallScore,
    verdict,
    criteria: [
      { code: "pertinencia", label: "Pertinencia", weight: 0.3, average_score: overallScore },
      { code: "coherencia", label: "Coherencia", weight: 0.25, average_score: overallScore },
      { code: "fundamentacion", label: "Fundamentación", weight: 0.25, average_score: overallScore },
      { code: "metodologia", label: "Metodología", weight: 0.2, average_score: overallScore },
    ],
    criteria_averages: {
      pertinencia: overallScore,
      coherencia: overallScore,
      fundamentacion: overallScore,
      metodologia: overallScore,
    },
    strengths: ["Fortaleza consolidada."],
    improvements: ["Oportunidad de mejora consolidada."],
    closing_message: `Cierre para ${verdict} con ${overallScore.toFixed(2)}.`,
    human_in_the_loop_notice: "Validación docente requerida.",
    completed_at: "2026-12-22T12:00:00Z",
  };
}

function makeCompletedSessionDto(sessionId = "sess-res-1") {
  return {
    session_id: sessionId,
    document_id: "doc-1",
    experience_version: "v2",
    jury_profile: "ESTANDAR_UTS",
    state: "COMPLETED",
    current_question_index: 2,
    total_questions: 3,
    max_follow_ups_per_question: 1,
    active_question: null,
    evaluation_criteria: [],
    custom_vocabulary: [],
    idempotent_reused: true,
    ai_fallback_used: false,
    planning_model_used: "fake",
    created_at: "2026-12-22T11:50:00Z",
    completed_at: "2026-12-22T12:00:00Z",
  };
}

export async function runResultsPhaseTests(srcRoot, tempDir) {
  const reactStub = path.join(tempDir, "res-react.mjs");
  fs.writeFileSync(
    reactStub,
    ["useState", "useEffect", "useRef", "useCallback", "useMemo", "useReducer"]
      .map((n) => `export const ${n} = (...a) => globalThis.__RES_REACT__.${n}(...a);`)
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

  const sm = await import(bundle("domain/states/auraV2StateMachine.ts", "res-sm.mjs"));
  const rules = await import(bundle("domain/rules/auraV2TurnRules.ts", "res-rules.mjs"));
  const api = await import(bundle("infrastructure/api/auraV2ResultsApiClient.ts", "res-api.mjs"));
  const { useAuraV2DefenseSession } = await import(
    bundle("presentation/hooks/useAuraV2DefenseSession.ts", "res-session-hook.mjs")
  );
  const { useAuraV2DefenseResults } = await import(
    bundle("presentation/hooks/useAuraV2DefenseResults.ts", "res-results-hook.mjs")
  );

  // 1) Máquina de estados: recuperación directa a COMPLETED y animación hablando durante cierre.
  let s = sm.createInitialAuraV2Snapshot();
  s = sm.transitionAuraV2State(s, { type: "REQUEST_WELCOME_SPEECH" });
  s = sm.transitionAuraV2State(s, { type: "CONTINUE" });
  s = sm.transitionAuraV2State(s, { type: "SELECT_DOCUMENT_VALID" });
  s = sm.transitionAuraV2State(s, { type: "START_ANALYSIS" });
  s = sm.transitionAuraV2State(s, { type: "ANALYSIS_SUCCEEDED" });
  s = sm.transitionAuraV2State(s, { type: "ENTER_READY_CONFIRM" });
  s = sm.transitionAuraV2State(s, { type: "CONFIRM_READY" });
  assert.equal(s.stage, "PREPARING_DEFENSE");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_TURN_COMPLETED" });
  assert.equal(s.stage, "DEFENSE_COMPLETED");
  assert.equal(s.visualState, "finalizado");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CLOSING_SPEECH_STARTED" });
  assert.equal(s.visualState, "hablando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CLOSING_SPEECH_ENDED" });
  assert.equal(s.visualState, "finalizado");

  // 2) pickMostAdvancedSession evita retrocesos ante reintentos idempotentes históricos.
  const q1 = { sessionId: "s", state: "AURA_SPEAKING", currentQuestionIndex: 1, activeQuestion: { index: 1, isFollowUp: false } };
  const q0Fu = { sessionId: "s", state: "AURA_SPEAKING", currentQuestionIndex: 0, activeQuestion: { index: 0, isFollowUp: true } };
  const q0Main = { sessionId: "s", state: "AURA_SPEAKING", currentQuestionIndex: 0, activeQuestion: { index: 0, isFollowUp: false } };
  const done = { sessionId: "s", state: "COMPLETED", currentQuestionIndex: 2, activeQuestion: null };
  assert.equal(rules.pickMostAdvancedSession(q1, q0Fu), q1);
  assert.equal(rules.pickMostAdvancedSession(q0Fu, q0Main), q0Fu);
  assert.equal(rules.pickMostAdvancedSession(done, q1), done);
  assert.equal(rules.pickMostAdvancedSession(q1, done), done);

  // 3) API de resultados: 3 veredictos exactos sin recalcular + TTS cierre sin texto arbitrario.
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;
  globalThis.window = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  let fetchHandler = null;
  const fetchCalls = [];
  globalThis.fetch = async (url, options = {}) => {
    fetchCalls.push({ url, options });
    return fetchHandler(url, options);
  };

  try {
    for (const [verdict, score] of [
      ["APROBADO", 4.15],
      ["APLAZADO", 2.45],
      ["NO_APROBADO", 0.85],
    ]) {
      fetchHandler = () => Response.json(makeResultsDto(verdict, score));
      const parsed = await api.requestV2DefenseResults("sess-res-1");
      assert.equal(parsed.verdict, verdict);
      assert.equal(parsed.overallScore, score);
      assert.equal(parsed.criteria.length, 4);
    }

    fetchHandler = () =>
      new Response(new Blob(["mp3"], { type: "audio/mpeg" }), {
        status: 200,
        headers: { "X-Tutoia-V2-Script-Id": "SESSION_CLOSING", "X-Tutoia-Tts-Model": "edge" },
      });
    const speech = await api.requestV2ClosingSpeechSynthesis("sess-res-1");
    assert.equal(speech.scriptId, "SESSION_CLOSING");
    assert.equal(fetchCalls.at(-1).options.body, undefined, "POST /results/speech no debe enviar texto arbitrario");

    // 4) Recuperación de sesión COMPLETED con active_question=null sin error ni nueva sesión.
    let completedCallbackCount = 0;
    let failedCount = 0;
    fetchCalls.length = 0;
    fetchHandler = () => Response.json(makeCompletedSessionDto("sess-res-1"));
    const sessHook = createHookHarness((reactMock) => {
      globalThis.__RES_REACT__ = reactMock;
      return useAuraV2DefenseSession({
        playScript: async () => "tts",
        playSessionSpeech: async () => "tts",
        stopSpeech: () => {},
        onIntroStarted: () => {},
        onIntroEnded: () => {},
        onSessionReady: () => {},
        onSessionCompleted: () => { completedCallbackCount += 1; },
        onSessionFailed: () => { failedCount += 1; },
        onQuestionSpeechStarted: () => {},
        onQuestionSpeechEnded: () => {},
        onQuestionAudioUnavailable: () => {},
      });
    });
    await sessHook.render().startDefense("doc-1");
    assert.equal(completedCallbackCount, 1);
    assert.equal(failedCount, 0);
    assert.equal(fetchCalls.length, 1);
    sessHook.unmount();

    // 5) Hook de resultados: error -> retry -> locución única -> replay bloquea solapamiento -> fallback audio.
    let playCount = 0;
    let nextPlayOutcome = "tts";
    let resolvePlay = null;
    let resultsCall = 0;
    fetchHandler = () => {
      resultsCall += 1;
      return resultsCall === 1
        ? Response.json({ detail: "Fallo temporal" }, { status: 502 })
        : Response.json(makeResultsDto("APROBADO", 4.3));
    };
    const resHook = createHookHarness((reactMock) => {
      globalThis.__RES_REACT__ = reactMock;
      return useAuraV2DefenseResults({
        session: { sessionId: "sess-res-1", state: "COMPLETED", activeQuestion: null },
        isCompletedStage: true,
        playClosingSpeech: (_sid, _text, hooks) => {
          playCount += 1;
          hooks?.onStarted?.();
          if (resolvePlay) return new Promise((resolve) => { resolvePlay.push(() => { hooks?.onFinished?.(nextPlayOutcome); resolve(nextPlayOutcome); }); });
          hooks?.onFinished?.(nextPlayOutcome);
          return Promise.resolve(nextPlayOutcome);
        },
        stopSpeech: () => {},
        onClosingSpeechStarted: () => {},
        onClosingSpeechEnded: () => {},
      });
    });
    resHook.render();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(resHook.render().status, "error");
    assert.equal(playCount, 0);

    // Retry exitoso dispara locución automáticamente una sola vez.
    resolvePlay = [];
    resHook.current.retryLoad();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(resHook.render().status, "ready");
    assert.equal(playCount, 1);
    resHook.render(); // rerender no debe duplicar locución
    assert.equal(playCount, 1);
    // Replay mientras aún habla debe ignorarse.
    resHook.current.replayClosingSpeech();
    assert.equal(playCount, 1);
    resolvePlay.shift()();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(resHook.render().isSpeakingClosing, false);

    // Replay con bloqueo de audio conserva resultados y permite continuar leyendo.
    nextPlayOutcome = "blocked";
    resolvePlay = null;
    resHook.current.replayClosingSpeech();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(resHook.render().closingAudioIssue, "blocked");
    assert.equal(resHook.render().status, "ready");
    resHook.current.dismissAudioIssue();
    assert.equal(resHook.render().closingAudioIssue, null);

    resHook.current.reset();
    assert.equal(resHook.render().status, "idle");
    resHook.unmount();

    console.log("[PASS] Resultados V2 (5.4B): 3 veredictos, no-retroceso, recuperación COMPLETED, error/reintento y cierre TTS único");
  } finally {
    globalThis.fetch = origFetch;
    globalThis.window = origWindow;
    delete globalThis.__RES_REACT__;
  }
}
