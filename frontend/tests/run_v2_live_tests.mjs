import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

function bundleLiveModule(srcRoot, tempDir, entryRel, outName) {
  const outfile = path.join(tempDir, outName);
  esbuild.buildSync({
    entryPoints: [path.resolve(srcRoot, "..", entryRel)],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": srcRoot },
  });
  return pathToFileURL(outfile).href;
}

export async function runLiveLabTests(srcRoot, tempDir) {
  const engineMod = await import(
    bundleLiveModule(
      srcRoot,
      tempDir,
      "src/infrastructure/audio/auraV2LiveAudioEngine.ts",
      "live_audio_engine.mjs",
    )
  );
  const clientMod = await import(
    bundleLiveModule(
      srcRoot,
      tempDir,
      "src/infrastructure/api/auraV2LiveClient.ts",
      "live_api_client.mjs",
    )
  );

  // 1. Submuestreo 48 kHz -> 16 kHz y round-trip Base64 Int16
  const input48k = new Float32Array(480);
  for (let i = 0; i < input48k.length; i += 1) {
    input48k[i] = Math.sin((2 * Math.PI * i) / 48) * 0.5;
  }
  const pcm16k = engineMod.downsampleFloat32ToInt16Pcm(input48k, 48000, 16000);
  assert.equal(pcm16k.length, 160);
  const b64 = engineMod.int16ToBase64(pcm16k);
  const decoded = engineMod.base64ToInt16(b64);
  assert.equal(decoded.length, 160);
  assert.equal(decoded[5], pcm16k[5]);

  // 2. Motor WebAudio: captura continua, reproducción progresiva, barge-in y dispose
  let stoppedSources = 0;
  let startedSources = 0;
  let trackStopped = 0;
  let ctxClosed = 0;
  let audioProcHandler = null;

  class FakeLiveAudioContext {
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
      return {
        gain: { value: 1 },
        connect() {},
        disconnect() {},
      };
    }
    createAnalyser() {
      return {
        fftSize: 128,
        frequencyBinCount: 64,
        smoothingTimeConstant: 0.72,
        connect() {},
        disconnect() {},
        getByteFrequencyData(arr) {
          arr.fill(64);
        },
      };
    }
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
    createScriptProcessor() {
      const node = {
        onaudioprocess: null,
        connect() {},
        disconnect() {},
      };
      return new Proxy(node, {
        set(target, prop, value) {
          target[prop] = value;
          if (prop === "onaudioprocess") {
            audioProcHandler = value;
          }
          return true;
        },
      });
    }
    createBuffer(_channels, length, _sampleRate) {
      return {
        duration: length / 24000,
        copyToChannel() {},
      };
    }
    createBufferSource() {
      return {
        buffer: null,
        onended: null,
        connect() {},
        disconnect() {},
        start() {
          startedSources += 1;
        },
        stop() {
          stoppedSources += 1;
        },
      };
    }
  }

  globalThis.window = {
    AudioContext: FakeLiveAudioContext,
    location: { protocol: "http:", host: "localhost:5173" },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        async getUserMedia() {
          return {
            getTracks: () => [{ onended: null, stop: () => { trackStopped += 1; } }],
          };
        },
      },
    },
  });

  let micChunks = 0;
  let firstPlayed = 0;
  let bargeIns = 0;
  let speechStarts = 0;
  let speechEnds = 0;
  const engine = new engineMod.AuraV2LiveAudioEngine({
    onMicPcmChunk() {
      micChunks += 1;
    },
    onUserSpeechStart() {
      speechStarts += 1;
    },
    onUserSpeechEnd() {
      speechEnds += 1;
    },
    onClientBargeIn() {
      bargeIns += 1;
    },
    onFirstAudioPlayed() {
      firstPlayed += 1;
    },
    onTelemetry() {},
    onError(msg) {
      throw new Error(`No se esperaba error: ${msg}`);
    },
  });

  await engine.start();

  // Encolar dos chunks progresivos de salida 24kHz
  const outPcm = new Int16Array(240).fill(500);
  const outB64 = engineMod.int16ToBase64(outPcm);
  engine.enqueuePcm24k(outB64, 24000);
  engine.enqueuePcm24k(outB64, 24000);
  assert.equal(startedSources, 2);
  assert.equal(firstPlayed, 1);
  assert.equal(engine.isPlaying(), true);

  // Simular voz del usuario mientras AURA reproduce -> barge-in inmediato
  assert.ok(audioProcHandler);
  const loudFrame = new Float32Array(2048).fill(0.2);
  for (let i = 0; i < 4; i += 1) {
    audioProcHandler({ inputBuffer: { getChannelData: () => loudFrame } });
  }
  assert.ok(micChunks >= 4);
  assert.equal(speechStarts, 1);
  assert.equal(bargeIns, 1);
  assert.equal(stoppedSources, 2, "Barge-in debe cancelar de inmediato los nodos de audio activos");
  assert.equal(engine.isPlaying(), false);

  // Silencio prolongado -> fin de intervención
  const quietFrame = new Float32Array(2048).fill(0.0);
  for (let i = 0; i < 12; i += 1) {
    audioProcHandler({ inputBuffer: { getChannelData: () => quietFrame } });
  }
  assert.equal(speechEnds, 1);

  engine.dispose();
  assert.equal(trackStopped, 1);
  assert.equal(ctxClosed, 1);

  // 3. URL WS y mapeo de métricas
  assert.equal(
    clientMod.buildAuraV2LiveWsUrl("/api/v2/aura/live/ws"),
    "ws://localhost:5173/api/v2/aura/live/ws",
  );
  const mapped = clientMod.mapLiveMetrics({
    model_used: "gemini-live-1",
    voice_used: "Fola",
    connection_ms: 110,
    first_audio_received_ms: 340,
    first_audio_played_ms: 390,
    turns_completed: 2,
    interruptions_count: 1,
    usage: { prompt_tokens: 100, response_tokens: 50, total_tokens: 150 },
  });
  assert.equal(mapped.modelUsed, "gemini-live-1");
  assert.equal(mapped.firstAudioPlayedMs, 390);
  assert.equal(mapped.usage.totalTokens, 150);

  console.log("[PASS] auraV2LiveAudioEngine + auraV2LiveClient: PCM, barge-in, VAD, métricas y dispose");
}
