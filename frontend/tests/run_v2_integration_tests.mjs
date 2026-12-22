import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const srcRoot = path.join(frontendRoot, "src");

export function createHookHarness(hookFn) {
  let states = [];
  let refs = [];
  let memos = [];
  let callbacks = [];
  let effects = [];
  let cleanups = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let cbIdx = 0;
  let effIdx = 0;
  let lastResult = null;
  let renderCount = 0;

  const sameDeps = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

  const reactMock = {
    useState(init) {
      const idx = stateIdx++;
      if (!(idx in states)) states[idx] = typeof init === "function" ? init() : init;
      const setter = (next) => {
        states[idx] = typeof next === "function" ? next(states[idx]) : next;
      };
      return [states[idx], setter];
    },
    useReducer(reducer, initArg, initFn) {
      const idx = stateIdx++;
      if (!(idx in states)) states[idx] = initFn ? initFn(initArg) : initArg;
      const dispatch = (action) => {
        states[idx] = reducer(states[idx], action);
      };
      return [states[idx], dispatch];
    },
    useRef(init) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx];
    },
    useMemo(factory, deps) {
      const idx = memoIdx++;
      if (!memos[idx] || !sameDeps(memos[idx].deps, deps)) {
        memos[idx] = { value: factory(), deps };
      }
      return memos[idx].value;
    },
    useCallback(fn, deps) {
      const idx = cbIdx++;
      if (!callbacks[idx] || !sameDeps(callbacks[idx].deps, deps)) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn;
    },
    useEffect(fn, deps) {
      const idx = effIdx++;
      const prev = effects[idx];
      if (!prev || !sameDeps(prev.deps, deps)) {
        effects[idx] = { fn, deps, pending: true };
      }
    },
  };

  function render() {
    stateIdx = 0;
    refIdx = 0;
    memoIdx = 0;
    cbIdx = 0;
    effIdx = 0;
    renderCount += 1;
    lastResult = hookFn(reactMock);
    for (let i = 0; i < effects.length; i += 1) {
      if (effects[i]?.pending) {
        effects[i].pending = false;
        if (cleanups[i]) cleanups[i]();
        cleanups[i] = effects[i].fn() || null;
      }
    }
    return lastResult;
  }

  function unmount() {
    for (let i = 0; i < cleanups.length; i += 1) {
      if (cleanups[i]) cleanups[i]();
      cleanups[i] = null;
    }
  }

  return {
    render,
    unmount,
    get current() {
      return lastResult;
    },
    get renderCount() {
      return renderCount;
    },
  };
}

export async function runExperienceIntegrationTests() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tutoia-v2-hook-"));
  try {
    const speechCalls = [];
    let micStartCount = 0;
    let micStopCount = 0;
    let latestRec = null;
    let playBehavior = async () => "tts";
    let pendingPlayResolve = null;

    class FakeRecognition {
      constructor() {
        this.lang = "es-CO";
        this.continuous = true;
        this.interimResults = true;
        this.onresult = null;
        this.onerror = null;
        this.onend = null;
        latestRec = this;
      }
      start() {
        micStartCount += 1;
      }
      stop() {
        micStopCount += 1;
        this.onend?.();
      }
      abort() {
        micStopCount += 1;
      }
    }

    globalThis.window = {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      SpeechRecognition: FakeRecognition,
    };

    const reactStubPath = path.join(tempDir, "react-stub.mjs");
    fs.writeFileSync(
      reactStubPath,
      `
      export const useState = (...a) => globalThis.__REACT_MOCK__.useState(...a);
      export const useReducer = (...a) => globalThis.__REACT_MOCK__.useReducer(...a);
      export const useRef = (...a) => globalThis.__REACT_MOCK__.useRef(...a);
      export const useMemo = (...a) => globalThis.__REACT_MOCK__.useMemo(...a);
      export const useCallback = (...a) => globalThis.__REACT_MOCK__.useCallback(...a);
      export const useEffect = (...a) => globalThis.__REACT_MOCK__.useEffect(...a);
      `,
    );

    const voiceStubPath = path.join(tempDir, "voice-stub.mjs");
    fs.writeFileSync(
      voiceStubPath,
      `
      export function useAuraV2VoicePlayback() {
        const ref = globalThis.__REACT_MOCK__.useRef(null);
        if (!ref.current) {
          ref.current = {
            playScript: (scriptId, params, opts) => globalThis.__PLAY_SCRIPT__(scriptId, params, opts),
            playSessionSpeech: (sid, text, hooks) => globalThis.__PLAY_SESSION_SPEECH__(sid, text, hooks),
            stopSpeech: () => {},
            markAudioUnavailable: () => {},
            toggleMute: () => {},
          };
        }
        return {
          isMuted: false,
          voiceStatus: null,
          isSpeakingDocumentPrompt: false,
          telemetryRef: { current: { audioLevel: 0, frequencyBins: [], source: "none" } },
          ...ref.current,
        };
      }
      `,
    );

    const analysisStubPath = path.join(tempDir, "analysis-stub.mjs");
    fs.writeFileSync(
      analysisStubPath,
      `
      export const buildCompletedSpeechRequest = (doc) => ({
        scriptId: "ANALYSIS_COMPLETED_WITH_METADATA",
        params: { project_title: doc?.project.title || "Proyecto" },
      });
      export const buildReadyConfirmationSpeechRequest = (doc) => ({
        scriptId: "ASK_READY_CONFIRMATION",
        params: { student_names: doc?.project.authors?.[0]?.fullName || "" },
      });
      export function useAuraV2Analysis(cb) {
        globalThis.__ANALYSIS_CB__ = cb;
        const ref = globalThis.__REACT_MOCK__.useRef(null);
        if (!ref.current) {
          ref.current = {
            startAnalysis: async () => {},
            cancelAnalysis: () => {},
            retryMetadata: () => {},
            resetAnalysis: () => {},
          };
        }
        return {
          progress: null,
          analysisResult: globalThis.__ANALYSIS_DOC__ || null,
          completedDocId: "11111111-1111-4111-8111-111111111111",
          metadataStatus: globalThis.__META_STATUS__ || "idle",
          ...ref.current,
        };
      }
      `,
    );

    const apiStubPath = path.join(tempDir, "api-stub.mjs");
    fs.writeFileSync(
      apiStubPath,
      `
      export const tutoiaApi = {
        createV2DefenseSession: (docId, key, signal) => globalThis.__CREATE_V2_SESSION__(docId, key, signal),
        getV2DefenseSession: (sid, signal) => globalThis.__GET_V2_SESSION__(sid, signal),
      };
      `,
    );

    const outfile = path.join(tempDir, "useAuraV2Experience.mjs");
    await esbuild.build({
      entryPoints: [path.join(srcRoot, "presentation/hooks/useAuraV2Experience.ts")],
      bundle: true,
      format: "esm",
      platform: "node",
      outfile,
      alias: {
        "@": srcRoot,
        react: reactStubPath,
        "@/presentation/hooks/useAuraV2VoicePlayback": voiceStubPath,
        "@/presentation/hooks/useAuraV2Analysis": analysisStubPath,
        "@/infrastructure/api/TutoiaApiFacade": apiStubPath,
      },
      plugins: [
        {
          name: "stub-local-hooks",
          setup(build) {
            build.onResolve({ filter: /^react$/ }, () => ({ path: reactStubPath }));
            build.onResolve({ filter: /useAuraV2VoicePlayback/ }, () => ({ path: voiceStubPath }));
            build.onResolve({ filter: /useAuraV2Analysis/ }, () => ({ path: analysisStubPath }));
            build.onResolve({ filter: /TutoiaApiFacade/ }, () => ({ path: apiStubPath }));
          },
        },
      ],
    });

    const { useAuraV2Experience } = await import(pathToFileURL(outfile).href);
    const sessionCalls = [];
    const sessionSpeechCalls = [];
    let failNextSessionCreate = true;
    globalThis.__CREATE_V2_SESSION__ = async (docId, key) => {
      sessionCalls.push({ docId, key });
      if (failNextSessionCreate) {
        failNextSessionCreate = false;
        throw new Error("fallo temporal de red");
      }
      return {
        sessionId: "33333333-3333-4333-8333-333333333333",
        documentId: docId,
        experienceVersion: "v2",
        juryProfile: "ESTANDAR_UTS",
        state: "AURA_SPEAKING",
        currentQuestionIndex: 0,
        totalQuestions: 3,
        maxFollowUpsPerQuestion: 1,
        activeQuestion: {
          index: 0,
          thematicAxis: "PROBLEMA_Y_FUNDAMENTACION",
          questionText: "¿Qué problemática real abordaste en tu F-DC-125?",
          sourceSection: "Planteamiento del problema · F-DC-125",
          isFollowUp: false,
        },
        evaluationCriteria: [],
        customVocabulary: [],
        idempotentReused: false,
        aiFallbackUsed: true,
        planningModelUsed: "heuristic-v2-local",
        createdAt: "2026-12-22T00:00:00Z",
        completedAt: null,
      };
    };
    globalThis.__GET_V2_SESSION__ = async () => {
      throw new Error("no poll expected");
    };
    let sessionSpeechOutcome = "blocked";
    let holdSessionSpeech = null;
    globalThis.__PLAY_SESSION_SPEECH__ = async (sid, text, hooks) => {
      sessionSpeechCalls.push({ sid, text });
      if (holdSessionSpeech) {
        await holdSessionSpeech;
      }
      if (sessionSpeechOutcome instanceof Error) {
        throw sessionSpeechOutcome;
      }
      if (sessionSpeechOutcome === "tts" || sessionSpeechOutcome === "browser") {
        hooks?.onStarted?.();
        hooks?.onFinished?.(sessionSpeechOutcome);
      }
      return sessionSpeechOutcome;
    };
    globalThis.__PLAY_SCRIPT__ = async (scriptId, _params, opts) => {
      speechCalls.push(scriptId);
      return playBehavior(scriptId, opts);
    };

    const h = createHookHarness((mock) => {
      globalThis.__REACT_MOCK__ = mock;
      return useAuraV2Experience();
    });

    // 1. Single welcome on mount across repeated rerenders
    h.render();
    await new Promise((r) => setTimeout(r, 25));
    for (let i = 0; i < 10; i += 1) h.render();
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(speechCalls, ["WELCOME_INTRO"], "Welcome debe ejecutarse exactamente UNA vez");

    // 2. Transition to confirmation even when summary audio fails (without stale refs!)
    const fakeDoc = {
      project: { title: "Sistema Evaluador UTS", authors: [{ fullName: "Ana Pérez", studentCode: null }] },
    };
    globalThis.__ANALYSIS_DOC__ = null;
    globalThis.__META_STATUS__ = "loading";
    h.current.handleContinue();
    await new Promise((r) => setTimeout(r, 10));
    h.render();
    h.current.handleFileChosen({ name: "proyecto.pdf", size: 2048 });
    h.render();
    globalThis.__ANALYSIS_CB__.onStart();
    globalThis.__ANALYSIS_CB__.onSucceeded();
    h.render();
    playBehavior = async (scriptId) => {
      if (scriptId === "ANALYSIS_COMPLETED_WITH_METADATA") return "failed";
      if (scriptId === "ASK_READY_CONFIRMATION") return "blocked";
      return "tts";
    };
    // Trigger onPlayScript passing readyDoc directly while mock hook state is still stale
    globalThis.__ANALYSIS_CB__.onPlayScript("ANALYSIS_COMPLETED_WITH_METADATA", {}, true, fakeDoc);
    await new Promise((r) => setTimeout(r, 20));
    h.render();
    assert.equal(h.current.stage, "AWAITING_READY_CONFIRM", "Debe pasar a confirmación aunque el audio falle");
    assert.equal(micStartCount, 0, "No debe activar micrófono involuntariamente si audio falló/bloqueado");

    // 3. Strict mutual exclusion between ASK_READY_CONFIRMATION synthesis/playback and mic
    playBehavior = async (scriptId, opts) => {
      if (scriptId === "ASK_READY_CONFIRMATION") {
        await new Promise((resolve) => {
          pendingPlayResolve = () => {
            opts?.hooks?.onStarted?.();
            resolve();
          };
        });
        return "tts";
      }
      return "tts";
    };
    h.current.handleReplay();
    h.render();
    assert.equal(h.current.isConfirmVoiceActive, true);
    h.current.handleStartConfirmMic();
    assert.equal(micStartCount, 0, "Micrófono debe estar bloqueado durante síntesis de ASK_READY_CONFIRMATION");
    pendingPlayResolve();
    await new Promise((r) => setTimeout(r, 20));
    h.render();
    assert.equal(h.current.isConfirmVoiceActive, false);
    assert.equal(micStartCount, 1, "Micrófono debe iniciar SOLO al finalizar la reproducción");

    // 4. Differentiate denied, no-speech, and generic recognition errors; buttons remain operational
    latestRec.onerror({ error: "not-allowed" });
    h.render();
    assert.equal(h.current.confirmMicStatus, "denied");
    h.current.handleStartConfirmMic();
    h.render();
    latestRec.onerror({ error: "no-speech" });
    h.render();
    assert.equal(h.current.confirmMicStatus, "no-speech");
    h.current.handleStartConfirmMic();
    h.render();
    latestRec.onerror({ error: "network" });
    h.render();
    assert.equal(h.current.confirmMicStatus, "error");

    const micBeforeConfirm = micStartCount;
    playBehavior = async () => "tts";
    h.current.handleConfirmReady();
    await new Promise((r) => setTimeout(r, 25));
    h.render();
    assert.equal(h.current.stage, "DEFENSE_ERROR", "Fallo al crear sesión debe mostrar DEFENSE_ERROR");
    assert.equal(sessionCalls.length, 1);

    // En DEFENSE_ERROR, pulsar Repetir NO debe reproducir REQUEST_FDC_125.
    const speechCountInError = speechCalls.length;
    h.current.handleReplay();
    assert.equal(speechCalls.length, speechCountInError, "DEFENSE_ERROR no debe disparar REQUEST_FDC_125");

    // Reintentar con audio bloqueado: misma Idempotency-Key y NO pasa automáticamente a READY_TO_LISTEN.
    sessionSpeechOutcome = "blocked";
    h.current.handleRetryDefense();
    await new Promise((r) => setTimeout(r, 25));
    h.render();
    assert.equal(sessionCalls.length, 2);
    assert.equal(sessionCalls[0].key, sessionCalls[1].key, "Reintento debe conservar la misma Idempotency-Key");
    assert.equal(h.current.stage, "DEFENSE_ACTIVE", "Audio bloqueado NO debe pasar automáticamente a READY_TO_LISTEN");
    assert.equal(h.current.defenseAudioIssue, "blocked");
    assert.equal(micStartCount, micBeforeConfirm, "No debe activar micrófono automáticamente");

    // Acción explícita «Continuar leyendo» sí pasa a DEFENSE_READY_TO_LISTEN.
    h.current.handleContinueReadingDefense();
    h.render();
    assert.equal(h.current.stage, "DEFENSE_READY_TO_LISTEN");

    // Mientras Repetir está en vuelo (síntesis/reproducción), un segundo clic queda bloqueado.
    let releaseSpeech;
    holdSessionSpeech = new Promise((r) => { releaseSpeech = r; });
    sessionSpeechOutcome = "tts";
    h.current.handleReplay();
    h.render();
    assert.equal(h.current.isDefenseVoiceBusy, true);
    h.current.handleReplayDefenseQuestion();
    assert.equal(sessionSpeechCalls.length, 2, "Segundo clic de Repetir durante solicitud debe bloquearse");
    releaseSpeech();
    holdSessionSpeech = null;
    await new Promise((r) => setTimeout(r, 20));
    h.render();
    assert.equal(h.current.isDefenseVoiceBusy, false);
    assert.equal(h.current.stage, "DEFENSE_READY_TO_LISTEN");
    assert.equal(sessionCalls.length, 2);

    // Fase 5.3A.1: si hay respuesta grabada, Repetir pregunta la conserva al finalizar
    h.current.oralCapture.capturedClip = { sizeBytes: 512 };
    h.render();
    assert.equal(h.current.stage, "DEFENSE_READY_TO_LISTEN");
    h.unmount();

    console.log("[PASS] useAuraV2Experience integración: 5.2.1 + 5.3A.1 audio bloqueado, bloqueo Repetir, DEFENSE_ERROR y replay");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
