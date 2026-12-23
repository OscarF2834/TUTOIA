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

  // Silencio breve (12 frames ~512 ms) NO debe cerrar la intervención con silencio de 1800 ms
  const quietFrame = new Float32Array(2048).fill(0.0);
  for (let i = 0; i < 12; i += 1) {
    audioProcHandler({ inputBuffer: { getChannelData: () => quietFrame } });
  }
  assert.equal(speechEnds, 0, "Una pausa breve de ~512 ms no debe cerrar el turno");

  // Pausa más larga (~853 ms) seguida de voz debe cancelar el cierre pendiente
  for (let i = 0; i < 8; i += 1) {
    audioProcHandler({ inputBuffer: { getChannelData: () => quietFrame } });
  }
  audioProcHandler({ inputBuffer: { getChannelData: () => loudFrame } });
  for (let i = 0; i < 20; i += 1) {
    audioProcHandler({ inputBuffer: { getChannelData: () => quietFrame } });
  }
  assert.equal(speechEnds, 0, "Retomar la palabra debe cancelar el contador de silencio");

  // Silencio sostenido >= 1800 ms (~44 frames a 48 kHz) sí debe disparar fin de intervención
  for (let i = 0; i < 25; i += 1) {
    audioProcHandler({ inputBuffer: { getChannelData: () => quietFrame } });
  }
  assert.equal(speechEnds, 1, "El silencio sostenido >= 1800 ms debe disparar onUserSpeechEnd");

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
    academic_session_id: "11111111-1111-4111-8111-111111111111",
    context_prep_ms: 14,
    connection_ms: 110,
    first_audio_received_ms: 340,
    first_audio_played_ms: 390,
    turns_completed: 2,
    interruptions_count: 1,
    usage: { prompt_tokens: 100, response_tokens: 50, total_tokens: 150 },
  });
  assert.equal(mapped.modelUsed, "gemini-live-1");
  assert.equal(mapped.academicSessionId, "11111111-1111-4111-8111-111111111111");
  assert.equal(mapped.contextPrepMs, 14);
  assert.equal(mapped.firstAudioPlayedMs, 390);
  assert.equal(mapped.usage.totalTokens, 150);

  // 4. Contexto académico de solo lectura para sesión vinculada
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.ok(String(url).includes("/api/v2/aura/live/context/sess-123"));
    return new Response(
      JSON.stringify({
        session_id: "sess-123",
        document_id: "doc-456",
        project_title: "Proyecto F-DC-125 UTS",
        authors_greeting: "Ana Pérez",
        jury_profile: "ESTANDAR_UTS",
        state: "LISTENING_STUDENT",
        active_question_index: 0,
        total_questions: 3,
        active_thematic_axis: "PROBLEMA_Y_FUNDAMENTACION",
        active_question_text: "¿Cuál fue el problema central?",
        active_source_section: "Planteamiento",
        is_follow_up: false,
        history_turns_count: 0,
        prep_latency_ms: 9,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const ctxPreview = await clientMod.fetchAuraV2LiveAcademicContext("sess-123");
  assert.equal(ctxPreview.sessionId, "sess-123");
  assert.equal(ctxPreview.activeThematicAxis, "PROBLEMA_Y_FUNDAMENTACION");
  assert.equal(ctxPreview.prepLatencyMs, 9);
  globalThis.fetch = origFetch;

  // 5. Reconstrucción incremental de transcripciones (deltas, revisiones, dedup y puntuación)
  const trMod = await import(
    bundleLiveModule(
      srcRoot,
      tempDir,
      "src/domain/rules/auraV2LiveTranscript.ts",
      "live_transcript_rules.mjs",
    )
  );
  let text = "";
  text = trMod.mergeIncrementalTranscript(text, "Hola,", "delta");
  text = trMod.mergeIncrementalTranscript(text, "Ana.", "delta");
  text = trMod.mergeIncrementalTranscript(text, " ¿Cómo", "delta");
  text = trMod.mergeIncrementalTranscript(text, "avanzaron", "delta");
  text = trMod.mergeIncrementalTranscript(text, "?", "delta");
  assert.equal(text, "Hola, Ana. ¿Cómo avanzaron?");
  // No duplicar si llega el mismo fragmento repetido o el acumulado completo
  assert.equal(trMod.mergeIncrementalTranscript(text, "avanzaron?", "delta"), text);
  assert.equal(trMod.mergeIncrementalTranscript("Hola Ana", "Hola Ana ¿cómo estás?", "delta"), "Hola Ana ¿cómo estás?");
  // Revisiones interinas reemplazan el buffer parcial
  assert.equal(trMod.mergeIncrementalTranscript("Nosotros usa", "Nosotros usamos ESP32", "revision"), "Nosotros usamos ESP32");

  // 6. Mapeo de métricas separadas (turnos y percentiles)
  const detailed = clientMod.mapLiveMetrics({
    user_turns_count: 3,
    aura_turns_count: 3,
    provider_turn_events: 9,
    usage_mode: "cumulative_monotonic",
    last_usage: { prompt_tokens: 180, response_tokens: 60, total_tokens: 240 },
    usage: { prompt_tokens: 180, response_tokens: 60, total_tokens: 240 },
    received_latency_stats: { count: 3, avg_ms: 420, p50_ms: 400, p95_ms: 510 },
    played_latency_stats: { count: 3, avg_ms: 455, p50_ms: 435, p95_ms: 545 },
  });
  assert.equal(detailed.userTurnsCount, 3);
  assert.equal(detailed.auraTurnsCount, 3);
  assert.equal(detailed.providerTurnEvents, 9);
  assert.equal(detailed.lastUsage.totalTokens, 240);
  assert.equal(detailed.playedLatencyStats.p95Ms, 545);

  console.log("[PASS] auraV2LiveAudioEngine + auraV2LiveClient + transcript rules: PCM, barge-in, VAD, transcripción incremental, métricas y dispose");
}
