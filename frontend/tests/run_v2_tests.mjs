import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";
import { runExperienceIntegrationTests } from "./run_v2_integration_tests.mjs";
import { runTranscriptionTests } from "./run_v2_transcription_tests.mjs";
import { runTurnCycleTests } from "./run_v2_turn_tests.mjs";
import { runResultsPhaseTests } from "./run_v2_results_tests.mjs";
import { runLiveLabTests } from "./run_v2_live_tests.mjs";
import { runNativeLiveIntegrationTests } from "./run_v2_native_live_tests.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const srcRoot = path.join(frontendRoot, "src");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tutoia-v2-tests-"));

function bundleModule(entryRelativePath, outputName) {
  const outfile = path.join(tempDir, outputName);
  esbuild.buildSync({
    entryPoints: [path.join(frontendRoot, entryRelativePath)],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": srcRoot },
  });
  return pathToFileURL(outfile).href;
}

async function runStateMachineTests() {
  const sm = await import(
    bundleModule("src/domain/states/auraV2StateMachine.ts", "state_machine.mjs")
  );
  let s = sm.createInitialAuraV2Snapshot();
  assert.equal(s.stage, "WELCOME_IDLE");
  assert.equal(s.visualState, "bienvenida");
  assert.equal(s.canContinue, false);

  assert.equal(sm.transitionAuraV2State(s, { type: "CONTINUE" }).stage, "WELCOME_IDLE");

  s = sm.transitionAuraV2State(s, { type: "REQUEST_WELCOME_SPEECH" });
  assert.equal(s.stage, "WELCOME_PREPARING_SPEECH");
  assert.equal(s.visualState, "analizando");
  assert.equal(s.canContinue, true);

  s = sm.transitionAuraV2State(s, { type: "AUTOPLAY_BLOCKED" });
  assert.equal(s.stage, "WELCOME_AUTOPLAY_BLOCKED");
  assert.equal(s.visualState, "bienvenida");
  assert.equal(s.autoplayBlocked, true);

  s = sm.transitionAuraV2State(s, { type: "REQUEST_WELCOME_SPEECH" });
  s = sm.transitionAuraV2State(s, { type: "SPEECH_STARTED" });
  assert.equal(s.stage, "WELCOME_SPEAKING");
  assert.equal(s.visualState, "hablando");

  // Continue while speaking -> REQUESTING_DOCUMENT (hablando)
  s = sm.transitionAuraV2State(s, { type: "CONTINUE" });
  assert.equal(s.stage, "REQUESTING_DOCUMENT");
  assert.equal(s.visualState, "hablando");
  assert.equal(s.isDocumentStage, true);
  assert.equal(s.canContinue, false);

  // Prompt finished -> AWAITING_DOCUMENT (bienvenida)
  s = sm.transitionAuraV2State(s, { type: "DOCUMENT_PROMPT_ENDED" });
  assert.equal(s.stage, "AWAITING_DOCUMENT");
  assert.equal(s.visualState, "bienvenida");

  // Invalid file -> DOCUMENT_ERROR
  s = sm.transitionAuraV2State(s, { type: "SELECT_DOCUMENT_INVALID", reason: "Formato no admitido." });
  assert.equal(s.stage, "DOCUMENT_ERROR");
  assert.equal(s.lastNotice, "Formato no admitido.");

  // Valid file -> DOCUMENT_SELECTED -> START_ANALYSIS -> CANCEL_ANALYSIS -> START_ANALYSIS -> ANALYSIS_SUCCEEDED
  s = sm.transitionAuraV2State(s, { type: "SELECT_DOCUMENT_VALID" });
  assert.equal(s.stage, "DOCUMENT_SELECTED");
  s = sm.transitionAuraV2State(s, { type: "START_ANALYSIS" });
  assert.equal(s.stage, "ANALYZING_DOCUMENT");
  assert.equal(s.visualState, "analizando");
  s = sm.transitionAuraV2State(s, { type: "CANCEL_ANALYSIS" });
  assert.equal(s.stage, "DOCUMENT_SELECTED");
  s = sm.transitionAuraV2State(s, { type: "START_ANALYSIS" });
  s = sm.transitionAuraV2State(s, { type: "ANALYSIS_FAILED", reason: "Timeout SSE" });
  assert.equal(s.stage, "DOCUMENT_ERROR");
  assert.equal(s.lastNotice, "Timeout SSE");
  s = sm.transitionAuraV2State(s, { type: "SELECT_DOCUMENT_VALID" });
  s = sm.transitionAuraV2State(s, { type: "START_ANALYSIS" });
  s = sm.transitionAuraV2State(s, { type: "ANALYSIS_SUCCEEDED" });
  assert.equal(s.stage, "DOCUMENT_SUMMARY");
  assert.equal(s.visualState, "bienvenida");
  s = sm.transitionAuraV2State(s, { type: "SUMMARY_SPEECH_STARTED" });
  assert.equal(s.visualState, "hablando");
  s = sm.transitionAuraV2State(s, { type: "SUMMARY_SPEECH_ENDED" });
  assert.equal(s.visualState, "bienvenida");

  // Phase 4.3: confirmation lifecycle
  s = sm.transitionAuraV2State(s, { type: "ENTER_READY_CONFIRM" });
  assert.equal(s.stage, "AWAITING_READY_CONFIRM");
  assert.equal(s.visualState, "bienvenida");
  s = sm.transitionAuraV2State(s, { type: "CONFIRM_SPEECH_STARTED" });
  assert.equal(s.visualState, "hablando");
  s = sm.transitionAuraV2State(s, { type: "CONFIRM_SPEECH_ENDED" });
  assert.equal(s.visualState, "bienvenida");
  s = sm.transitionAuraV2State(s, { type: "CONFIRM_LISTENING_STARTED" });
  assert.equal(s.visualState, "escuchando");
  assert.equal(s.isConfirmListening, true);
  s = sm.transitionAuraV2State(s, { type: "REQUEST_MORE_TIME" });
  assert.equal(s.stage, "AWAITING_READY_CONFIRM");
  assert.equal(s.visualState, "bienvenida");
  assert.ok(s.lastNotice && s.lastNotice.includes("Estoy listo"));
  s = sm.transitionAuraV2State(s, { type: "CONFIRM_AMBIGUOUS" });
  assert.equal(s.stage, "AWAITING_READY_CONFIRM");
  assert.ok(s.lastNotice && s.lastNotice.includes("No logré confirmar"));
  s = sm.transitionAuraV2State(s, { type: "CONFIRM_READY" });
  assert.equal(s.stage, "PREPARING_DEFENSE");
  assert.equal(s.visualState, "analizando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_INTRO_STARTED" });
  assert.equal(s.visualState, "hablando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_INTRO_ENDED" });
  assert.equal(s.visualState, "analizando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_SESSION_FAILED", reason: "error red" });
  assert.equal(s.stage, "DEFENSE_ERROR");
  assert.equal(s.visualState, "bienvenida");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_RETRY" });
  assert.equal(s.stage, "PREPARING_DEFENSE");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_SESSION_READY" });
  assert.equal(s.stage, "DEFENSE_ACTIVE");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_AUDIO_UNAVAILABLE", reason: "audio bloqueado" });
  assert.equal(s.stage, "DEFENSE_ACTIVE");
  assert.equal(s.lastNotice, "audio bloqueado");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CONTINUE_READING" });
  assert.equal(s.stage, "DEFENSE_READY_TO_LISTEN");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_SPEECH_STARTED" });
  assert.equal(s.visualState, "hablando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_SPEECH_ENDED" });
  assert.equal(s.stage, "DEFENSE_READY_TO_LISTEN");
  assert.equal(s.visualState, "bienvenida");

  // Phase 5.3A / 5.3A.1: local oral capture transitions & preserve captured answer on replay
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_REQUESTING" });
  assert.equal(s.stage, "DEFENSE_REQUESTING_PERMISSION");
  assert.equal(s.visualState, "analizando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_STARTED" });
  assert.equal(s.stage, "DEFENSE_LISTENING");
  assert.equal(s.visualState, "escuchando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_PROCESSING" });
  assert.equal(s.stage, "DEFENSE_PROCESSING_AUDIO");
  assert.equal(s.visualState, "analizando");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_COMPLETED" });
  assert.equal(s.stage, "DEFENSE_ANSWER_CAPTURED");
  assert.equal(s.visualState, "bienvenida");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_SPEECH_STARTED" });
  assert.equal(s.stage, "DEFENSE_ACTIVE");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_SPEECH_ENDED", hasCapturedAnswer: true });
  assert.equal(s.stage, "DEFENSE_ANSWER_CAPTURED", "Repetir pregunta debe conservar respuesta grabada");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_SPEECH_STARTED" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_QUESTION_AUDIO_UNAVAILABLE", reason: "fallo tts" });
  assert.equal(s.stage, "DEFENSE_ACTIVE");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CONTINUE_READING", hasCapturedAnswer: true });
  assert.equal(s.stage, "DEFENSE_ANSWER_CAPTURED", "CONTINUE_READING tras fallo al repetir debe restaurar ANSWER_CAPTURED");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_CANCELLED" });
  assert.equal(s.stage, "DEFENSE_READY_TO_LISTEN");
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_REQUESTING" });
  s = sm.transitionAuraV2State(s, { type: "DEFENSE_CAPTURE_FAILED", reason: "Permiso denegado" });
  assert.equal(s.stage, "DEFENSE_READY_TO_LISTEN");
  assert.equal(s.lastNotice, "Permiso denegado");

  // Remove document -> AWAITING_DOCUMENT
  s = sm.transitionAuraV2State(s, { type: "CLEAR_DOCUMENT" });
  assert.equal(s.stage, "AWAITING_DOCUMENT");

  // Back to welcome -> WELCOME_READY
  s = sm.transitionAuraV2State(s, { type: "BACK_TO_WELCOME" });
  assert.equal(s.stage, "WELCOME_READY");
  assert.equal(s.isDocumentStage, false);

  // Replay -> speaking -> speech failed -> ready with notice
  s = sm.transitionAuraV2State(s, { type: "REPLAY_WELCOME" });
  s = sm.transitionAuraV2State(s, { type: "SPEECH_FAILED", reason: "sin red" });
  assert.equal(s.stage, "WELCOME_READY");
  assert.equal(s.lastNotice, "sin red");

  console.log("[PASS] auraV2StateMachine: bienvenida + fase 4.1 + fase 4.2B SSE");

  const rules = await import(bundleModule("src/domain/rules/fdcFileRules.ts", "fdc_rules.mjs"));
  assert.equal(rules.validateFdcFile({ name: "informe.pdf", size: 1024 }), null);
  assert.equal(rules.validateFdcFile({ name: "informe.docx", size: 2048 }), null);
  assert.ok(rules.validateFdcFile({ name: "archivo.txt", size: 512 }));
  assert.ok(rules.validateFdcFile({ name: "vacio.pdf", size: 0 }));
  assert.ok(rules.validateFdcFile({ name: "gigante.pdf", size: rules.MAX_FDC_FILE_SIZE_BYTES + 1 }));
  console.log("[PASS] fdcFileRules reutilizadas: PDF/DOCX válidos y rechazo de inválidos");

  const sseMod = await import(
    bundleModule("src/infrastructure/api/auraV2SseParser.ts", "sse_parser.mjs")
  );
  const validDocId = "11111111-1111-4111-8111-111111111111";
  const validProjId = "22222222-2222-4222-8222-222222222222";
  const received = [];
  const parser = sseMod.createAuraV2SseParser((evt) => received.push(evt));
  const raw1 =
    'id: a1-1\r\nevent: document_received\r\ndata: {"analysis_id":"a1","event_id":"a1-1","event":"document_received","seq":1,"timestamp":"2026-12-21T00:00:00Z","message_code":"FDC_DOCUMENT_RECEIVED","data":{}}\r\n\r\n';
  const dup = raw1;
  const outOfOrder =
    'data: {"analysis_id":"a1","event_id":"a1-0","event":"validation_started","seq":0,"timestamp":"t","message_code":"C","data":{}}\n\n';
  const doneEvt =
    `data: {"analysis_id":"a1","event_id":"a1-2","event":"analysis_completed","seq":2,"timestamp":"t","message_code":"FDC_ANALYSIS_COMPLETED","data":{"document_id":"${validDocId}","project_id":"${validProjId}"}}\n\n`;
  const afterDone =
    'data: {"analysis_id":"a1","event_id":"a1-3","event":"analysis_error","seq":3,"timestamp":"t","message_code":"ERR","data":{}}\n\n';
  parser.feed(raw1.slice(0, 28));
  parser.feed(raw1.slice(28) + dup + outOfOrder + doneEvt.slice(0, 40));
  parser.feed(doneEvt.slice(40) + afterDone);
  parser.flush();
  assert.equal(received.length, 2);
  assert.equal(received[0].event, "document_received");
  assert.equal(received[1].event, "analysis_completed");
  assert.equal(parser.hasReceivedTerminal(), true);

  // Reject inconsistent analysis_id
  const mismatchParser = sseMod.createAuraV2SseParser(() => {});
  mismatchParser.feed(raw1);
  assert.throws(() =>
    mismatchParser.feed(
      'data: {"analysis_id":"a2","event_id":"a2-2","event":"analysis_started","seq":2,"timestamp":"t","message_code":"S","data":{}}\n\n',
    ),
  );

  // Reject analysis_completed without valid UUID document_id / project_id
  const badDoneParser = sseMod.createAuraV2SseParser(() => {});
  assert.throws(() =>
    badDoneParser.feed(
      'data: {"analysis_id":"a1","event_id":"a1-1","event":"analysis_completed","seq":1,"timestamp":"t","message_code":"DONE","data":{"document_id":"not-a-uuid"}}\n\n',
    ),
  );

  const partialParser = sseMod.createAuraV2SseParser(() => {});
  partialParser.feed(raw1);
  partialParser.flush();
  assert.equal(partialParser.hasReceivedTerminal(), false);

  // Client test: terminal SSE processed immediately even while HTTP stream stays OPEN
  const clientMod = await import(
    bundleModule("src/infrastructure/api/auraV2ApiClient.ts", "api_client.mjs")
  );
  const encoder = new TextEncoder();
  const originalFetch = globalThis.fetch;
  let readerCancelled = false;
  let readCalls = 0;

  // Invalid Content-Type must be rejected
  globalThis.fetch = async () =>
    new Response("ok", { status: 200, headers: { "content-type": "application/json" } });
  await assert.rejects(
    () => clientMod.requestV2FdcUploadStream(new File(["%PDF"], "a.pdf"), () => {}),
    (err) => err.code === "SSE_INVALID_CONTENT_TYPE",
  );

  // Open stream that emits analysis_completed and NEVER closes on server side
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        pull(controller) {
          readCalls += 1;
          if (readCalls === 1) {
            controller.enqueue(encoder.encode(raw1 + doneEvt));
          }
          // Intentionally never calls controller.close()!
        },
        cancel() {
          readerCancelled = true;
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } },
    );

  const openEvents = [];
  await clientMod.requestV2FdcUploadStream(
    new File(["%PDF"], "a.pdf"),
    (evt) => openEvents.push(evt.event),
  );
  assert.deepEqual(openEvents, ["document_received", "analysis_completed"]);
  assert.equal(readerCancelled, true, "Debe cancelar y liberar el reader al recibir terminal");
  globalThis.fetch = originalFetch;

  const scripts = await import(bundleModule("src/domain/rules/auraV2Scripts.ts", "scripts.mjs"));
  assert.equal(
    scripts.formatAuthorsForV2Speech([
      { fullName: "Ana Pérez", studentCode: null },
      { fullName: "Luis Gómez", studentCode: null },
    ]),
    "Ana Pérez y Luis Gómez",
  );
  assert.equal(scripts.sanitizeStudentNamesForV2Speech("Pedro 123"), null);
  assert.equal(scripts.sanitizeTitleForV2Speech("https://malo.co"), null);
  assert.equal(scripts.sanitizeTitleForV2Speech("Proyecto <script>"), null);
  assert.ok(
    scripts
      .getAuraV2FallbackText("ANALYSIS_COMPLETED_WITH_METADATA", {
        project_title: "Evaluador inteligente UTS",
        student_names: "Ana Pérez",
      })
      .includes("Evaluador inteligente UTS"),
  );
  console.log("[PASS] auraV2SseParser + open-stream terminal + auraV2Scripts");

  // Phase 4.3: deterministic confirmation intent classification & final-delta extraction
  const confirmMod = await import(
    bundleModule("src/domain/rules/auraV2Confirmation.ts", "confirmation.mjs")
  );
  assert.equal(confirmMod.classifyReadyConfirmation("Sí"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Estoy listo"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Estamos listas, adelante"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Claro que sí, comencemos"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Estoy listo para empezar"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Estoy lista para iniciar"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Estamos listos para comenzar"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Estamos listas para empezar"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Sí, podemos comenzar"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Sí, podemos empezar"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Sí, estoy listo para iniciar"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Sí, estamos listos para comenzar"), "affirmative");
  assert.equal(confirmMod.classifyReadyConfirmation("Para un momento"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("No estoy listo"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("No estamos listos todavía"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("Todavía no"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("Necesito un momento"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("Espera un segundo"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("casi estoy listo"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("si me das dos minutos"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("quiero esperar antes de empezar"), "negative");
  assert.equal(confirmMod.classifyReadyConfirmation("¿estamos listos?"), "ambiguous");
  assert.equal(confirmMod.classifyReadyConfirmation("tal vez sí"), "ambiguous");
  assert.equal(confirmMod.classifyReadyConfirmation("creo que sí"), "ambiguous");
  assert.equal(confirmMod.classifyReadyConfirmation("ehhh"), "ambiguous");
  assert.equal(confirmMod.classifyReadyConfirmation("tal vez"), "ambiguous");
  assert.equal(confirmMod.classifyReadyConfirmation(""), "ambiguous");
  assert.equal(confirmMod.extractNewFinalUtterance("", "Hola"), "Hola");
  assert.equal(confirmMod.extractNewFinalUtterance("Hola", "Hola"), "");
  assert.equal(confirmMod.extractNewFinalUtterance("Hola", "Hola estoy listo"), "estoy listo");

  // ASK_READY_CONFIRMATION singular / plural / generic fallback
  const askSingular = scripts.getAuraV2FallbackText("ASK_READY_CONFIRMATION", {
    student_names: "Ana Pérez",
  });
  const askPlural = scripts.getAuraV2FallbackText("ASK_READY_CONFIRMATION", {
    student_names: "Ana Pérez y Luis Gómez",
  });
  const askGeneric = scripts.getAuraV2FallbackText("ASK_READY_CONFIRMATION", {});
  assert.ok(askSingular.includes("Ana Pérez"));
  assert.ok(askPlural.includes("Ana Pérez y Luis Gómez"));
  assert.ok(askGeneric.length > 10 && !askGeneric.includes("{student_names}"));
  console.log("[PASS] auraV2Confirmation + ASK_READY_CONFIRMATION fallbacks");
}

async function runVoiceControllerTests() {
  let closedCount = 0;
  let spokenTexts = [];
  let ctxState = "running";

  class FakeAudioContext {
    constructor() {
      this.state = ctxState;
      this.currentTime = 0;
      this.destination = {};
    }
    async resume() {
      if (ctxState === "suspended-blocked") return;
      this.state = "running";
    }
    async close() {
      closedCount += 1;
      this.state = "closed";
    }
    async decodeAudioData() {
      return { duration: 0.1 };
    }
    createAnalyser() {
      return {
        fftSize: 128,
        smoothingTimeConstant: 0.78,
        frequencyBinCount: 64,
        connect() {},
        getByteFrequencyData(arr) {
          arr.fill(100);
        },
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {} },
        connect() {},
        disconnect() {},
      };
    }
    createBufferSource() {
      return {
        buffer: null,
        onended: null,
        connect() {},
        disconnect() {},
        start() {
          setTimeout(() => {
            if (this.onended) this.onended();
          }, 15);
        },
        stop() {},
      };
    }
  }

  globalThis.window = {
    AudioContext: FakeAudioContext,
    requestAnimationFrame: (cb) => setTimeout(() => cb(performance.now()), 5),
    cancelAnimationFrame: (id) => clearTimeout(id),
    speechSynthesis: {
      getVoices: () => [{ name: "Microsoft Sabina", lang: "es-MX", localService: true }],
      cancel: () => {},
      speak: (utterance) => {
        spokenTexts.push(utterance.text);
        setTimeout(() => utterance.onend && utterance.onend(), 10);
      },
    },
  };
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
    }
  };

  const { AuraV2VoiceController } = await import(
    bundleModule("src/infrastructure/audio/AuraV2VoiceController.ts", "voice_controller.mjs")
  );

  let apiCalls = 0;
  let abortedCalls = 0;
  const fakeApi = {
    async synthesizeV2Speech(_id, _params, signal) {
      apiCalls += 1;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () =>
            resolve({
              blob: { arrayBuffer: async () => new ArrayBuffer(8) },
              scriptId: "WELCOME_INTRO",
              modelUsed: "edge-tts:es-CO-SalomeNeural",
              fallbackReason: null,
              speechFallbackHint: null,
            }),
          25,
        );
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          abortedCalls += 1;
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    },
    async synthesizeV2SessionSpeech() {
      return {
        blob: { arrayBuffer: async () => new ArrayBuffer(8) },
        scriptId: "SESSION_Q1",
        modelUsed: "edge-tts:es-CO-SalomeNeural",
        fallbackReason: null,
        speechFallbackHint: null,
      };
    },
  };

  const c1 = new AuraV2VoiceController(fakeApi);
  c1.preloadWelcomeOnce();
  const r1 = await c1.playScript("WELCOME_INTRO", { onTelemetry() {}, onPlaybackStart() {} }, {}, true);
  assert.equal(r1, "tts");
  assert.equal(apiCalls, 1);

  ctxState = "suspended-blocked";
  const c2 = new AuraV2VoiceController(fakeApi);
  const r2 = await c2.playScript("WELCOME_INTRO", { onTelemetry() {}, onPlaybackStart() {} });
  assert.equal(r2, "blocked");
  ctxState = "running";

  let startedStatus = null;
  const failingApi = {
    async synthesizeV2Speech() {
      throw new Error("502");
    },
    async synthesizeV2SessionSpeech() {
      throw new Error("502");
    },
  };
  const c3 = new AuraV2VoiceController(failingApi);
  assert.equal(c3.probeBrowserVoices().hasLocalSpanishVoice, true);
  const r3 = await c3.playScript(
    "ANALYSIS_COMPLETED_WITH_METADATA",
    {
      onTelemetry() {},
      onPlaybackStart(status) {
        startedStatus = status;
      },
    },
    { project_title: "Sistema de tutorías UTS", student_names: "Ana Pérez" },
  );
  assert.equal(r3, "browser");
  assert.equal(startedStatus.engine, "browser");
  assert.equal(startedStatus.isLocalBrowserVoice, true);
  assert.equal(spokenTexts.length, 1);
  assert.ok(spokenTexts[0].includes("Sistema de tutorías UTS"));
  assert.ok(spokenTexts[0].includes("Ana Pérez"));

  const c4 = new AuraV2VoiceController(fakeApi);
  const pending = c4.playScript("REQUEST_FDC_125", { onTelemetry() {}, onPlaybackStart() {} });
  await new Promise((resolve) => setTimeout(resolve, 5));
  c4.dispose();
  c4.dispose();
  assert.equal(await pending, "cancelled");
  assert.equal(abortedCalls, 1);
  assert.equal(closedCount, 1);

  const rSessionTts = await c1.playSessionSpeech("sess-1", "Pregunta 1", {
    onTelemetry() {},
    onPlaybackStart() {},
  });
  assert.equal(rSessionTts, "tts");

  const rSessionFallback = await c3.playSessionSpeech(
    "sess-1",
    "¿Qué problemática central abordaste en tu F-DC-125?",
    { onTelemetry() {}, onPlaybackStart() {} },
  );
  assert.equal(rSessionFallback, "browser");
  assert.ok(spokenTexts.some((t) => t.includes("problemática central")));

  // 404, 409, 422 y 429 en TTS de sesión NO deben caer a Web Speech API.
  const { ApiHttpError } = await import(
    bundleModule("src/infrastructure/api/httpClient.ts", "http_client.mjs")
  );
  const spokenBeforeSemanticErr = spokenTexts.length;
  for (const statusCode of [404, 409, 422, 429]) {
    const semanticErrApi = {
      async synthesizeV2Speech() {
        throw new Error("unused");
      },
      async synthesizeV2SessionSpeech() {
        throw new ApiHttpError(statusCode, `HTTP_${statusCode}`, "Estado inválido");
      },
    };
    const cSemantic = new AuraV2VoiceController(semanticErrApi);
    await assert.rejects(
      () => cSemantic.playSessionSpeech("sess-bad", "No debe leerse", { onTelemetry() {}, onPlaybackStart() {} }),
      (err) => err.status === statusCode,
    );
  }
  assert.equal(spokenTexts.length, spokenBeforeSemanticErr, "404/409/422/429 nunca deben activar Web Speech");

  console.log("[PASS] AuraV2VoiceController: dedup, autoplay, fallback, session TTS (sin fallback 404/409/422/429), abort y dispose");
}

async function runOralCaptureTests() {
  const vadMod = await import(bundleModule("src/domain/rules/auraV2VadRules.ts", "vad_rules.mjs"));
  const cfg = {
    speechRmsThreshold: 0.02,
    minSpeechMs: 500,
    pauseToleranceMs: 400,
    silenceTimeoutMs: 1000,
    maxDurationSeconds: 10,
    minAudioBytes: 100,
  };
  let vad = vadMod.createInitialVadState();
  // Silencio sostenido ANTES de detectar voz nunca cierra automáticamente.
  let res = vadMod.evaluateVadTick(vad, 0.001, 5000, 5000, true, cfg);
  assert.equal(res.nextState.hasSpoken, false);
  assert.equal(res.shouldAutoStopOnSilence, false);

  // Voz detectada -> pausa corta tolerada -> silencio sostenido dispara auto-cierre.
  res = vadMod.evaluateVadTick(res.nextState, 0.08, 600, 5600, true, cfg);
  assert.equal(res.nextState.hasSpoken, true);
  res = vadMod.evaluateVadTick(res.nextState, 0.001, 300, 5900, true, cfg);
  assert.equal(res.shouldAutoStopOnSilence, false, "Pausa corta debe tolerarse");
  res = vadMod.evaluateVadTick(res.nextState, 0.001, 1200, 7100, true, cfg);
  assert.equal(res.shouldAutoStopOnSilence, true, "Silencio sostenido tras voz debe cerrar");
  res = vadMod.evaluateVadTick(res.nextState, 0.08, 100, 10500, true, cfg);
  assert.equal(res.maxDurationReached, true);

  // Prueba de AuraV2MicRecorderAdapter con micrófono simulado
  let trackStopped = 0;
  let micCtxClosed = 0;
  let simulatedRmsByte = 150; // ~0.17 RMS > threshold
  let micMode = "ok";

  class FakeMicAudioContext {
    constructor() {
      this.state = "running";
    }
    createAnalyser() {
      return {
        fftSize: 128,
        frequencyBinCount: 64,
        smoothingTimeConstant: 0.72,
        getByteTimeDomainData(arr) {
          arr.fill(simulatedRmsByte);
        },
        getByteFrequencyData(arr) {
          arr.fill(80);
        },
      };
    }
    createMediaStreamSource() {
      return { connect() {} };
    }
    async decodeAudioData() {
      throw new Error("skip wav resample in unit test");
    }
    async close() {
      micCtxClosed += 1;
      this.state = "closed";
    }
  }

  class FakeMediaRecorder {
    static isTypeSupported(mime) {
      return mime === "audio/webm";
    }
    constructor(_stream, opts) {
      this.mimeType = opts?.mimeType || "audio/webm";
      this.state = "inactive";
      this.ondataavailable = null;
      this.onstop = null;
    }
    start() {
      this.state = "recording";
      setTimeout(() => {
        if (this.state === "recording" && this.ondataavailable) {
          const payload = micMode === "empty" ? new Uint8Array(10) : new Uint8Array(256);
          this.ondataavailable({ data: new Blob([payload], { type: this.mimeType }) });
        }
      }, 15);
    }
    stop() {
      if (this.state !== "recording") return;
      this.state = "inactive";
      setTimeout(() => this.onstop && this.onstop(), 5);
    }
  }

  globalThis.MediaRecorder = FakeMediaRecorder;
  globalThis.window.AudioContext = FakeMicAudioContext;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        async getUserMedia() {
          if (micMode === "denied") {
            const err = new Error("denied");
            err.name = "NotAllowedError";
            throw err;
          }
          return {
            getTracks: () => [{ stop: () => { trackStopped += 1; } }],
          };
        },
      },
    },
  });

  const { AuraV2MicRecorderAdapter } = await import(
    bundleModule("src/infrastructure/audio/AuraV2MicRecorderAdapter.ts", "mic_adapter.mjs")
  );

  // 1. Permiso denegado
  micMode = "denied";
  let errCode = null;
  const mic1 = new AuraV2MicRecorderAdapter(cfg);
  const startedDenied = await mic1.start({
    onFrame() {},
    onProcessing() {},
    onCaptured() {},
    onError(code) { errCode = code; },
  });
  assert.equal(startedDenied, false);
  assert.equal(errCode, "denied");

  // 2. Grabación válida con telemetría + liberación de tracks y AudioContext
  micMode = "ok";
  simulatedRmsByte = 155;
  let captured = null;
  let frames = 0;
  const mic2 = new AuraV2MicRecorderAdapter({ ...cfg, minSpeechMs: 10 });
  const startedOk = await mic2.start({
    onFrame(frame) {
      if (frame.telemetry.source === "microphone") frames += 1;
    },
    onProcessing() {},
    onCaptured(audio) { captured = audio; },
    onError() {},
  });
  assert.equal(startedOk, true);
  await new Promise((r) => setTimeout(r, 45));
  mic2.finish();
  await new Promise((r) => setTimeout(r, 35));
  assert.ok(frames >= 1, "Debe emitir telemetría de micrófono");
  assert.ok(captured && captured.sizeBytes >= 256, "Debe entregar audio capturado localmente");
  assert.equal(trackStopped, 1);
  assert.ok(micCtxClosed >= 1);
  mic2.dispose();

  // 3. Audio vacío o sin voz -> error 'empty'
  micMode = "empty";
  simulatedRmsByte = 128; // silencio
  errCode = null;
  const mic3 = new AuraV2MicRecorderAdapter(cfg);
  await mic3.start({
    onFrame() {},
    onProcessing() {},
    onCaptured() { throw new Error("no debe capturar vacío"); },
    onError(code) { errCode = code; },
  });
  await new Promise((r) => setTimeout(r, 35));
  mic3.finish();
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(errCode, "empty");
  mic3.dispose();

  // 4. Fase 5.3A.1: inicios concurrentes bloqueados + cancelación durante getUserMedia detiene stream tardío
  let resolveSlowMic;
  let getUserMediaCalls = 0;
  let lateTracksStopped = 0;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia() {
          getUserMediaCalls += 1;
          return new Promise((resolve) => {
            resolveSlowMic = () =>
              resolve({
                getTracks: () => [{ onended: null, stop: () => { lateTracksStopped += 1; } }],
              });
          });
        },
      },
    },
  });
  const mic4 = new AuraV2MicRecorderAdapter(cfg);
  const pFirst = mic4.start({ onFrame() {}, onProcessing() {}, onCaptured() {}, onError() {} });
  const secondBlocked = await mic4.start({ onFrame() {}, onProcessing() {}, onCaptured() {}, onError() {} });
  assert.equal(secondBlocked, false, "Inicio concurrente debe bloquearse");
  assert.equal(getUserMediaCalls, 1);
  mic4.cancel();
  resolveSlowMic();
  assert.equal(await pFirst, false);
  assert.equal(lateTracksStopped, 1, "Stream tardío tras cancel debe detenerse de inmediato");

  // 5. shouldContinue() == false post-getUserMedia (ej. AURA empezó a hablar) detiene stream sin grabar
  const mic5 = new AuraV2MicRecorderAdapter(cfg);
  const pBlockedPost = mic5.start({
    shouldContinue: () => false,
    onFrame() {},
    onProcessing() {},
    onCaptured() {},
    onError() {},
  });
  resolveSlowMic();
  assert.equal(await pBlockedPost, false);
  assert.equal(lateTracksStopped, 2);

  // 6. Desconexión del micrófono (track.onended) y callbacks obsoletos aislados
  let lastTrackRef = null;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        async getUserMedia() {
          const track = { onended: null, stop: () => { trackStopped += 1; } };
          lastTrackRef = track;
          return { getTracks: () => [track] };
        },
      },
    },
  });
  let disconnectErr = null;
  const mic6 = new AuraV2MicRecorderAdapter(cfg);
  await mic6.start({
    onFrame() {},
    onProcessing() {},
    onCaptured() { throw new Error("no debe capturar tras desconexión"); },
    onError(code) { disconnectErr = code; },
  });
  lastTrackRef.onended();
  assert.equal(disconnectErr, "unavailable");
  mic6.dispose();

  // 7. Fase 5.3A.2: AudioContext faltante/fallido aborta y libera stream; parada inesperada nunca acepta parcial
  const origAudioCtx = globalThis.window.AudioContext;
  globalThis.window.AudioContext = undefined;
  let noCtxErr = null;
  let noCtxTracksStopped = 0;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        async getUserMedia() {
          return { getTracks: () => [{ onended: null, stop: () => { noCtxTracksStopped += 1; } }] };
        },
      },
    },
  });
  const mic7 = new AuraV2MicRecorderAdapter(cfg);
  const startedNoCtx = await mic7.start({
    onFrame() {},
    onProcessing() {},
    onCaptured() { throw new Error("no debe capturar sin AudioContext"); },
    onError(code) { noCtxErr = code; },
  });
  assert.equal(startedNoCtx, false);
  assert.equal(noCtxErr, "unavailable");
  assert.equal(noCtxTracksStopped, 1);
  mic7.dispose();
  globalThis.window.AudioContext = origAudioCtx;

  // Parada inesperada (sin finish ni cancel) nunca entrega audio parcial
  let unexpectedRec = null;
  class UnexpectedStopRecorder extends FakeMediaRecorder {
    constructor(stream, opts) {
      super(stream, opts);
      unexpectedRec = this;
    }
  }
  globalThis.MediaRecorder = UnexpectedStopRecorder;
  let unexpectedErr = null;
  const mic8 = new AuraV2MicRecorderAdapter({ ...cfg, minSpeechMs: 10 });
  await mic8.start({
    onFrame() {},
    onProcessing() {},
    onCaptured() { throw new Error("parada inesperada nunca debe aceptar audio parcial"); },
    onError(code) { unexpectedErr = code; },
  });
  await new Promise((r) => setTimeout(r, 30));
  unexpectedRec.state = "inactive";
  unexpectedRec.onstop();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(unexpectedErr, "unavailable");
  mic8.dispose();

  // Duración máxima independiente de requestAnimationFrame (rAF detenido)
  const origRaf = globalThis.window.requestAnimationFrame;
  globalThis.window.requestAnimationFrame = () => 1;
  globalThis.MediaRecorder = FakeMediaRecorder;
  let maxDurErr = null;
  const mic9 = new AuraV2MicRecorderAdapter({ ...cfg, maxDurationSeconds: 0.04 });
  await mic9.start({
    onFrame() {},
    onProcessing() {},
    onCaptured() {},
    onError(code) { maxDurErr = code; },
  });
  await new Promise((r) => setTimeout(r, 85));
  assert.equal(maxDurErr, "empty", "El timer de duración máxima debe detener la grabación aunque rAF esté bloqueado");
  mic9.dispose();
  globalThis.window.requestAnimationFrame = origRaf;

  console.log("[PASS] auraV2VadRules + AuraV2MicRecorderAdapter (5.3A.2 AudioContext, parada inesperada y duración máxima)");
}

try {
  await runStateMachineTests();
  await runVoiceControllerTests();
  await runOralCaptureTests();
  await runExperienceIntegrationTests();
  await runTranscriptionTests(srcRoot, tempDir);
  await runTurnCycleTests(srcRoot, tempDir);
  await runResultsPhaseTests(srcRoot, tempDir);
  await runLiveLabTests(srcRoot, tempDir);
  await runNativeLiveIntegrationTests(srcRoot);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
