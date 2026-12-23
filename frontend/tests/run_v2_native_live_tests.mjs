import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";
import { createHookHarness } from "./run_v2_integration_tests.mjs";

function installFakeMediaAndWs() {
  const createdSockets = [];
  let micRequests = 0;
  let tracksStopped = 0;
  let ctxClosed = 0;

  class FakeWs {
    static OPEN = 1;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWs.OPEN;
      this.sent = [];
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      createdSockets.push(this);
      setTimeout(() => this.onopen?.(), 0);
    }
    send(raw) {
      this.sent.push(JSON.parse(raw));
    }
    emit(obj) {
      this.onmessage?.({ data: JSON.stringify(obj) });
    }
    close(_code = 1000, reason = "") {
      if (this.readyState === FakeWs.CLOSED) return;
      this.readyState = FakeWs.CLOSED;
      this.onclose?.({ reason });
    }
  }

  class FakeAudioContext {
    constructor() {
      this.sampleRate = 48000;
      this.currentTime = 1.0;
      this.state = "running";
      this.destination = {};
    }
    async resume() {
      this.state = "running";
    }
    async close() {
      ctxClosed += 1;
      this.state = "closed";
    }
    createGain() {
      return { gain: { value: 1 }, connect() {}, disconnect() {} };
    }
    createAnalyser() {
      return {
        fftSize: 128,
        frequencyBinCount: 64,
        smoothingTimeConstant: 0.72,
        connect() {},
        disconnect() {},
        getByteFrequencyData(arr) {
          arr.fill(32);
        },
      };
    }
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
    createScriptProcessor() {
      return { onaudioprocess: null, connect() {}, disconnect() {} };
    }
    createBuffer(_ch, len) {
      return { duration: len / 24000, copyToChannel() {} };
    }
    createBufferSource() {
      return { buffer: null, onended: null, connect() {}, disconnect() {}, start() {}, stop() {} };
    }
  }

  globalThis.WebSocket = FakeWs;
  globalThis.window = {
    AudioContext: FakeAudioContext,
    location: { protocol: "http:", host: "localhost:5173" },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        async getUserMedia() {
          micRequests += 1;
          return {
            getTracks: () => [{ onended: null, stop: () => { tracksStopped += 1; } }],
          };
        },
      },
    },
  });

  return {
    createdSockets,
    getMicRequests: () => micRequests,
    getTracksStopped: () => tracksStopped,
    getCtxClosed: () => ctxClosed,
  };
}

const flush = (ms = 12) => new Promise((r) => setTimeout(r, ms));

export async function runNativeLiveIntegrationTests(srcRoot) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tutoia-v2-native-live-"));
  try {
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

    const buildWithStubs = (entryRel, outName, extraAliases = {}) => {
      const outfile = path.join(tempDir, outName);
      esbuild.buildSync({
        entryPoints: [path.resolve(srcRoot, "..", entryRel)],
        bundle: true,
        format: "esm",
        platform: "node",
        outfile,
        alias: { "@": srcRoot, react: reactStubPath, ...extraAliases },
      });
      return pathToFileURL(outfile).href;
    };

    // ── Prueba 1: Controlador compartido (exclusión simultánea, updateStage, barge-in, reconexión acotada y expiración) ──
    const env1 = installFakeMediaAndWs();
    let fallbackReasons = [];
    let expiredMessages = [];
    const ctrlMod = await import(
      buildWithStubs("src/presentation/hooks/useAuraV2LiveController.ts", "live_ctrl.mjs")
    );
    const ctrlHarness = createHookHarness((mock) => {
      globalThis.__REACT_MOCK__ = mock;
      return ctrlMod.useAuraV2LiveController({
        maxReconnects: 2,
        onFallbackToTraditional: (r) => fallbackReasons.push(r),
        onExpired: (m) => expiredMessages.push(m),
      });
    });

    ctrlHarness.render();
    const ok1 = await ctrlHarness.current.connect({
      wsPath: "/api/v2/aura/live/ws",
      mode: "native",
      stage: "WELCOME",
    });
    assert.equal(ok1, true);
    ctrlHarness.render();
    // Segunda conexión simultánea debe rechazarse
    const ok2 = await ctrlHarness.current.connect({
      wsPath: "/api/v2/aura/live/ws",
      mode: "native",
      stage: "UPLOAD",
    });
    assert.equal(ok2, false);
    assert.equal(env1.createdSockets.length, 1);

    await flush();
    const ws1 = env1.createdSockets[0];
    assert.equal(ws1.sent[0].type, "start");
    assert.equal(ws1.sent[0].mode, "native");
    assert.equal(ws1.sent[0].stage, "WELCOME");

    // Antes de confirmar `ready`, NO se considera activa ni controlando audio.
    ctrlHarness.render();
    assert.equal(ctrlHarness.current.isActive, false);
    assert.equal(ctrlHarness.current.isControllingAudio, false);
    assert.equal(ctrlHarness.current.isConnecting, true);
    assert.equal(ctrlHarness.current.isEngaged, true);

    // updateStage emitido durante el handshake se encola y se envía tras `ready`.
    assert.equal(ctrlHarness.current.updateStage({ stage: "UPLOAD", triggerPrompt: true }), true);
    assert.equal(ws1.sent.some((m) => m.type === "update_stage"), false);

    ws1.emit({ type: "ready", model_used: "mock:gemini-live-1", voice_used: "Fola", metrics: {} });
    ctrlHarness.render();
    assert.equal(ctrlHarness.current.isActive, true);
    assert.equal(ctrlHarness.current.isControllingAudio, true);
    assert.equal(ctrlHarness.current.connectedVoice, "Fola");
    assert.equal(ws1.sent.at(-1).type, "update_stage");
    assert.equal(ws1.sent.at(-1).stage, "UPLOAD");

    // updateStage en caliente
    assert.equal(ctrlHarness.current.updateStage({ stage: "ANALYZING", triggerPrompt: false }), true);
    assert.equal(ws1.sent.at(-1).type, "update_stage");
    assert.equal(ws1.sent.at(-1).stage, "ANALYZING");

    // Transcripción parcial + interrupción (barge-in) mientras AURA habla
    ws1.emit({ type: "output_transcript", text: "Hola, bienvenido", is_final: false, mode: "delta" });
    ws1.emit({ type: "audio_chunk", data: btoa("abcd"), sample_rate: 24000, turn_id: 1 });
    ctrlHarness.render();
    assert.equal(ctrlHarness.current.isAuraSpeaking, true);
    ctrlHarness.current.interrupt();
    ctrlHarness.render();
    assert.equal(ctrlHarness.current.isAuraSpeaking, false);
    assert.equal(ws1.sent.at(-1).type, "interrupt");
    assert.equal(ctrlHarness.current.transcripts[0].interrupted, true);
    assert.equal(ctrlHarness.current.transcripts[0].text, "Hola, bienvenido");

    // Reconexión acotada (maxReconnects=2 -> nunca bucle infinito)
    ws1.emit({ type: "context_update_requires_reconnect", stage: "SUMMARY", reason: "unsupported" });
    await flush();
    assert.equal(env1.createdSockets.length, 2);
    env1.createdSockets[1].emit({ type: "context_update_requires_reconnect", stage: "SUMMARY", reason: "unsupported" });
    await flush();
    assert.equal(env1.createdSockets.length, 3);
    env1.createdSockets[2].emit({ type: "context_update_requires_reconnect", stage: "SUMMARY", reason: "unsupported" });
    await flush();
    assert.equal(env1.createdSockets.length, 3, "No debe reconectar infinitamente tras agotar maxReconnects");
    assert.equal(fallbackReasons.length, 1);

    // Expiración controlada
    ctrlHarness.render();
    await ctrlHarness.current.connect({ wsPath: "/api/v2/aura/live/ws", mode: "native", stage: "UPLOAD" });
    await flush();
    const wsExp = env1.createdSockets.at(-1);
    wsExp.emit({ type: "ready", model_used: "mock:gemini-live-1", voice_used: "Fola", metrics: {} });
    wsExp.emit({ type: "session_expired", reason: "MAX_DURATION_REACHED", message: "Tiempo agotado." });
    ctrlHarness.render();
    assert.equal(ctrlHarness.current.status, "expired");
    assert.equal(expiredMessages.length, 1);

    // Cierre inesperado antes de `ready` pasa a error con motivo visible y fallback.
    fallbackReasons = [];
    ctrlHarness.render();
    await ctrlHarness.current.connect({ wsPath: "/api/v2/aura/live/ws", mode: "native", stage: "WELCOME" });
    await flush();
    const wsEarlyClose = env1.createdSockets.at(-1);
    wsEarlyClose.close(1006, "abnormal");
    ctrlHarness.render();
    assert.equal(ctrlHarness.current.status, "error");
    assert.ok(ctrlHarness.current.errorMessage?.includes("antes de confirmarse"));
    assert.equal(fallbackReasons.length, 1);

    ctrlHarness.unmount();
    assert.ok(env1.getTracksStopped() >= 1);
    assert.ok(env1.getCtxClosed() >= 1);

    // ── Prueba 2: useAuraV2Experience nativo (exclusión mutua, etapas, intenciones y respaldo) ──
    const env2 = installFakeMediaAndWs();
    let edgePlayScriptCalls = 0;
    let edgeSessionSpeechCalls = 0;
    let dictationStartCalls = 0;

    globalThis.__EDGE_PLAY__ = async () => {
      edgePlayScriptCalls += 1;
      return "tts";
    };
    globalThis.__EDGE_SESSION__ = async () => {
      edgeSessionSpeechCalls += 1;
      return "tts";
    };
    globalThis.__DICTATION_START__ = () => {
      dictationStartCalls += 1;
    };

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes("/api/v2/aura/live/status")) {
        return new Response(
          JSON.stringify({
            enabled: true,
            native_enabled: true,
            mock_mode: true,
            model: "gemini-live-1",
            fallback_models: ["gemini-4-live"],
            voice: "Fola",
            language: "es-CO",
            ws_path: "/api/v2/aura/live/ws",
            max_duration_seconds: 180,
            api_key_configured: true,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (String(url).includes("/api/v2/aura/sessions") && !String(url).includes("/speech")) {
        return new Response(
          JSON.stringify({
            session_id: "sess-live-1",
            document_id: "doc-live-1",
            experience_version: "v2",
            jury_profile: "ESTANDAR_UTS",
            state: "LISTENING_STUDENT",
            current_question_index: 0,
            total_questions: 3,
            max_follow_ups_per_question: 1,
            active_question: {
              index: 0,
              thematic_axis: "PROBLEMA_Y_FUNDAMENTACION",
              question_text: "¿Qué problema central abordaron?",
              source_section: "Planteamiento",
              is_follow_up: false,
            },
            evaluation_criteria: [],
            custom_vocabulary: [],
            idempotent_reused: false,
            ai_fallback_used: false,
            planning_model_used: "mock",
            created_at: new Date().toISOString(),
            completed_at: null,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch in native live test: ${url}`);
    };

    const voiceStubPath = path.join(tempDir, "voice-stub.mjs");
    fs.writeFileSync(
      voiceStubPath,
      `
      export function useAuraV2VoicePlayback() {
        const ref = globalThis.__REACT_MOCK__.useRef(null);
        if (!ref.current) {
          ref.current = {
            telemetryRef: { current: { audioLevel: 0, frequencyBins: [], source: "none" } },
            playScript: (...a) => globalThis.__EDGE_PLAY__(...a),
            playSessionSpeech: (...a) => globalThis.__EDGE_SESSION__(...a),
            playClosingSpeech: async () => "tts",
            stopSpeech: () => {},
            markAudioUnavailable: () => {},
            toggleMute: () => {},
          };
        }
        return {
          isMuted: false,
          voiceStatus: null,
          isSpeakingDocumentPrompt: false,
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
      export const buildReadyConfirmationSpeechRequest = () => ({
        scriptId: "ASK_READY_CONFIRMATION",
        params: {},
      });
      export function useAuraV2Analysis(cb) {
        globalThis.__EXP_ANALYSIS_CB__ = cb;
        return {
          progress: null,
          analysisResult: {
            documentId: "doc-live-1",
            project: { title: "Monitoreo UTS", authors: [{ fullName: "Ana Pérez" }] },
            analysis: { overallCoherenceLevel: "ALTA", detectedGaps: [] },
          },
          completedDocId: "doc-live-1",
          metadataStatus: "ready",
          startAnalysis: async () => {},
          cancelAnalysis: () => {},
          retryMetadata: () => {},
          resetAnalysis: () => {},
        };
      }
      `,
    );

    globalThis.window.SpeechRecognition = class {
      start() {
        dictationStartCalls += 1;
      }
      stop() {}
      abort() {}
    };

    const expMod = await import(
      buildWithStubs("src/presentation/hooks/useAuraV2Experience.ts", "exp_native_live.mjs", {
        "@/presentation/hooks/useAuraV2VoicePlayback": voiceStubPath,
        "@/presentation/hooks/useAuraV2Analysis": analysisStubPath,
      })
    );

    const expHarness = createHookHarness((mock) => {
      globalThis.__REACT_MOCK__ = mock;
      return expMod.useAuraV2Experience();
    });

    expHarness.render();
    await flush(25);
    expHarness.render();
    assert.equal(expHarness.current.liveMode.available, true);
    assert.equal(expHarness.current.stage, "WELCOME_AUTOPLAY_BLOCKED");
    assert.equal(edgePlayScriptCalls, 0, "En Live nativo no debe dispararse Edge TTS en bienvenida");

    // Activar voz con gesto del usuario -> Live nativo en WELCOME (connecting antes de `ready`)
    expHarness.current.handleActivateVoice();
    await flush();
    expHarness.render();
    assert.equal(expHarness.current.liveMode.active, false);
    assert.equal(expHarness.current.liveMode.connecting, true);
    const liveWs = env2.createdSockets[0];
    liveWs.emit({ type: "ready", model_used: "mock:gemini-live-1", voice_used: "Fola", metrics: {} });
    expHarness.render();
    assert.equal(expHarness.current.liveMode.active, true);
    assert.equal(expHarness.current.liveMode.voiceName, "Fola");
    assert.equal(expHarness.current.stage, "WELCOME_SPEAKING");
    assert.equal(edgePlayScriptCalls, 0);
    assert.equal(dictationStartCalls, 0);

    // Continuar -> UPLOAD sin Edge TTS
    expHarness.current.handleContinue();
    expHarness.render();
    assert.equal(liveWs.sent.at(-1).type, "update_stage");
    assert.equal(liveWs.sent.at(-1).stage, "UPLOAD");
    assert.equal(edgePlayScriptCalls, 0);

    // Seleccionar archivo válido y simular análisis completado -> SUMMARY -> turn_complete -> CONFIRMATION
    expHarness.current.handleFileChosen(new File(["%PDF-1.4 contenido valido"], "informe.pdf", { type: "application/pdf" }));
    expHarness.render();
    globalThis.__EXP_ANALYSIS_CB__.onStart();
    expHarness.render();
    globalThis.__EXP_ANALYSIS_CB__.onSucceeded();
    expHarness.render();
    globalThis.__EXP_ANALYSIS_CB__.onPlayScript("ANALYSIS_COMPLETED_WITH_METADATA", {}, true, {
      documentId: "doc-live-1",
      project: { title: "Monitoreo UTS", authors: [{ fullName: "Ana Pérez" }] },
    });
    expHarness.render();
    assert.equal(liveWs.sent.at(-1).stage, "SUMMARY");
    assert.equal(liveWs.sent.at(-1).document_id, "doc-live-1");

    liveWs.emit({ type: "turn_complete", metrics: {} });
    expHarness.render();
    assert.equal(expHarness.current.stage, "AWAITING_READY_CONFIRM");
    assert.equal(liveWs.sent.at(-1).stage, "CONFIRMATION");
    assert.equal(dictationStartCalls, 0, "SpeechRecognition tradicional no debe activarse con Live activo");

    // Intención negativa: permanece en AWAITING_READY_CONFIRM
    liveWs.emit({ type: "user_intent", intent: "REQUEST_MORE_TIME", stage: "CONFIRMATION", transcript: "Dame un momento" });
    expHarness.render();
    assert.equal(expHarness.current.stage, "AWAITING_READY_CONFIRM");

    // Intención afirmativa: avanza a PREPARING_DEFENSE y vincula DEFENSE_QUESTION sin Edge TTS
    liveWs.emit({ type: "user_intent", intent: "CONFIRM_READY", stage: "CONFIRMATION", transcript: "Sí, estoy listo" });
    await flush(30);
    expHarness.render();
    const sentStages = liveWs.sent.filter((m) => m.type === "update_stage").map((m) => m.stage);
    assert.ok(sentStages.includes("DEFENSE_QUESTION"), "Debe vincular la primera pregunta en Live");
    assert.equal(edgePlayScriptCalls, 0, "No debe usar Edge TTS para scripts mientras Live esté activo");
    assert.equal(edgeSessionSpeechCalls, 0, "No debe usar Edge TTS para la primera pregunta en Live");

    // Desconexión/error de Live conserva estado académico y activa fallback visible con reintento
    liveWs.emit({ type: "error", code: "LIVE_DOWN", message: "Conexión interrumpida." });
    expHarness.render();
    assert.equal(expHarness.current.liveMode.active, false);
    assert.equal(expHarness.current.liveMode.fallbackActive, true);
    assert.equal(expHarness.current.defenseSession?.sessionId, "sess-live-1");
    assert.ok(expHarness.current.liveMode.notice?.includes("Conexión interrumpida"));

    // Reintentar conexión desde el estado de error
    expHarness.current.liveMode.reconnectLive();
    await flush();
    const retryWs = env2.createdSockets.at(-1);
    assert.ok(retryWs && retryWs !== liveWs);
    retryWs.emit({ type: "ready", model_used: "mock:gemini-live-1", voice_used: "Fola", metrics: {} });
    expHarness.render();
    assert.equal(expHarness.current.liveMode.active, true);
    assert.equal(expHarness.current.liveMode.fallbackActive, false);

    expHarness.unmount();

    // ── Prueba 3: Pulsar «Continuar» directamente en bienvenida prioriza Live en UPLOAD sin Edge TTS ──
    const env3 = installFakeMediaAndWs();
    edgePlayScriptCalls = 0;
    const directHarness = createHookHarness((mock) => {
      globalThis.__REACT_MOCK__ = mock;
      return expMod.useAuraV2Experience();
    });
    directHarness.render();
    await flush(25);
    directHarness.render();
    directHarness.current.handleContinue();
    await flush();
    directHarness.render();
    assert.equal(env3.createdSockets.length, 1);
    assert.equal(env3.createdSockets[0].sent[0].stage, "UPLOAD");
    assert.equal(edgePlayScriptCalls, 0, "Continuar en bienvenida con Live nativo no debe usar Edge TTS");
    directHarness.unmount();

    globalThis.fetch = origFetch;
    console.log("[PASS] Fase 5.5D.2A: useAuraV2LiveController + useAuraV2Experience nativo (ready estricto, cola de etapa, exclusión mutua, fallback visible y reintento)");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
