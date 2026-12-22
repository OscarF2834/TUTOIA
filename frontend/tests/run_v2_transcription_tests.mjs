import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";
import { createHookHarness } from "./run_v2_integration_tests.mjs";

export async function runTranscriptionTests(srcRoot, tempDir) {
  const react = path.join(tempDir, "stt-react.mjs");
  fs.writeFileSync(react, ["useState", "useEffect", "useRef"]
    .map(name => `export const ${name} = (...args) => globalThis.__STT_REACT__.${name}(...args);`)
    .join("\n"));
  const outfile = path.join(tempDir, "stt-hook.mjs");
  esbuild.buildSync({
    entryPoints: [path.join(srcRoot, "presentation/hooks/useAuraV2Transcription.ts")],
    bundle: true, platform: "node", format: "esm", outfile,
    alias: { "@": srcRoot, react },
  });
  const { useAuraV2Transcription } = await import(pathToFileURL(outfile).href);
  const session = { sessionId: "session-1", activeQuestion: { index: 0, isFollowUp: false } };
  const recording = {
    playbackUrl: "blob:first", filename: "respuesta.webm",
    blob: new Blob(["audio"], { type: "audio/webm" }),
  };
  const dto = { session_id: "session-1", question_index: 0, is_follow_up: false, transcript: "  Mi respuesta.  " };
  let clip = recording;
  const hook = createHookHarness(reactMock => {
    globalThis.__STT_REACT__ = reactMock;
    return useAuraV2Transcription(session, clip);
  });
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (url, options) => new Promise(resolve => calls.push({ url, options, resolve }));
  try {
    const initial = hook.render();
    assert.equal(calls.length, 0, "grabar no equivale a consentir el envío");
    const pending = initial.transcribe();
    await initial.transcribe();
    assert.equal(calls.length, 1);
    const { url, options, resolve } = calls[0];
    assert.equal(url, "/api/v2/aura/sessions/session-1/transcriptions");
    assert.equal(options.method, "POST");
    assert.equal(options.body.get("question_index"), "0");
    assert.equal(options.body.get("is_follow_up"), "false");
    assert.equal(await options.body.get("audio").text(), "audio");
    assert.equal(hook.render().value.status, "pending");
    resolve(Response.json({ ...dto, question_index: 1 }));
    await pending;
    assert.equal(hook.render().value.status, "error", "rechazar otra pregunta");

    const retry = hook.current.transcribe();
    calls[1].resolve(Response.json(dto));
    await retry;
    assert.equal(hook.render().value.transcript, "Mi respuesta.");
    await hook.render().transcribe();
    assert.equal(calls.length, 2, "no duplicar una transcripción ya obtenida");

    clip = { ...recording, playbackUrl: "blob:second" };
    assert.equal(hook.render().value.status, "idle");
    const stale = hook.current.transcribe();
    clip = null;
    hook.render();
    assert.ok(calls[2].options.signal.aborted);
    calls[2].resolve(Response.json(dto));
    await stale;
    assert.equal(hook.render().value.status, "idle");

    clip = recording;
    const failed = hook.render().transcribe();
    calls[3].resolve(Response.json({ detail: "datos internos" }, { status: 502 }));
    await failed;
    assert.equal(hook.render().value.status, "error");
    assert.ok(!hook.current.value.message.includes("datos internos"));
    const cancelled = hook.current.transcribe();
    hook.render().cancel();
    assert.ok(calls[4].options.signal.aborted);
    calls[4].resolve(Response.json(dto));
    await cancelled;
    assert.equal(hook.render().value.status, "idle");
    console.log("[PASS] Transcripción V2: consentimiento, multipart, duplicados, reintento y descarte");
  } finally {
    hook.unmount();
    globalThis.fetch = original;
    delete globalThis.__STT_REACT__;
  }
}
