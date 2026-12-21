import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";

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

  // Valid file -> DOCUMENT_SELECTED -> PREPARE_ANALYSIS -> DOCUMENT_READY_FOR_ANALYSIS
  s = sm.transitionAuraV2State(s, { type: "SELECT_DOCUMENT_VALID" });
  assert.equal(s.stage, "DOCUMENT_SELECTED");
  s = sm.transitionAuraV2State(s, { type: "PREPARE_ANALYSIS" });
  assert.equal(s.stage, "DOCUMENT_READY_FOR_ANALYSIS");
  assert.ok(s.lastNotice.includes("fase 4.2"));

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

  console.log("[PASS] auraV2StateMachine: bienvenida + fase 4.1 documento");

  const rules = await import(bundleModule("src/domain/rules/fdcFileRules.ts", "fdc_rules.mjs"));
  assert.equal(rules.validateFdcFile({ name: "informe.pdf", size: 1024 }), null);
  assert.equal(rules.validateFdcFile({ name: "informe.docx", size: 2048 }), null);
  assert.ok(rules.validateFdcFile({ name: "archivo.txt", size: 512 }));
  assert.ok(rules.validateFdcFile({ name: "vacio.pdf", size: 0 }));
  assert.ok(rules.validateFdcFile({ name: "gigante.pdf", size: rules.MAX_FDC_FILE_SIZE_BYTES + 1 }));
  console.log("[PASS] fdcFileRules reutilizadas: PDF/DOCX válidos y rechazo de inválidos");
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
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 5),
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
  };
  const c3 = new AuraV2VoiceController(failingApi);
  assert.equal(c3.probeBrowserVoices().hasLocalSpanishVoice, true);
  const r3 = await c3.playScript("WELCOME_INTRO", {
    onTelemetry() {},
    onPlaybackStart(status) {
      startedStatus = status;
    },
  });
  assert.equal(r3, "browser");
  assert.equal(startedStatus.engine, "browser");
  assert.equal(startedStatus.isLocalBrowserVoice, true);
  assert.equal(spokenTexts.length, 1);

  const c4 = new AuraV2VoiceController(fakeApi);
  const pending = c4.playScript("REQUEST_FDC_125", { onTelemetry() {}, onPlaybackStart() {} });
  await new Promise((resolve) => setTimeout(resolve, 5));
  c4.dispose();
  c4.dispose();
  assert.equal(await pending, "cancelled");
  assert.equal(abortedCalls, 1);
  assert.equal(closedCount, 1);

  console.log("[PASS] AuraV2VoiceController: dedup, autoplay, fallback, abort y dispose idempotente");
}

try {
  await runStateMachineTests();
  await runVoiceControllerTests();
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
