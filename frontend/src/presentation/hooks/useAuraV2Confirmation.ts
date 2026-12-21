import { useCallback, useEffect, useRef, useState } from "react";
import type { ReadyMicStatus } from "@/domain/models/auraV2";
import {
  classifyReadyConfirmation,
  extractNewFinalUtterance,
  type ReadyConfirmationIntent,
} from "@/domain/rules/auraV2Confirmation";
import { BrowserSpeechDictationAdapter } from "@/infrastructure/audio/BrowserSpeechDictationAdapter";

export interface UseAuraV2ConfirmationCallbacks {
  readonly onIntent: (intent: ReadyConfirmationIntent, transcript: string) => void;
  readonly onListeningChange: (listening: boolean) => void;
}

export function useAuraV2Confirmation(callbacks: UseAuraV2ConfirmationCallbacks) {
  const [micStatus, setMicStatus] = useState<ReadyMicStatus>(() =>
    BrowserSpeechDictationAdapter.isSupported() ? "idle" : "unsupported",
  );
  const [interimTranscript, setInterimTranscript] = useState("");

  const adapterRef = useRef<BrowserSpeechDictationAdapter | null>(null);
  const runIdRef = useRef(0);
  const activeRunRef = useRef<number | null>(null);
  const lastFinalRef = useRef("");
  const mountedRef = useRef(true);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const stopListening = useCallback((nextStatus: ReadyMicStatus = "paused") => {
    runIdRef.current += 1;
    activeRunRef.current = null;
    lastFinalRef.current = "";
    adapterRef.current?.stop();
    if (!mountedRef.current) return;
    setInterimTranscript("");
    setMicStatus((prev) => (prev === "unsupported" ? "unsupported" : nextStatus));
    callbacksRef.current.onListeningChange(false);
  }, []);

  const startListening = useCallback(() => {
    if (!BrowserSpeechDictationAdapter.isSupported()) {
      setMicStatus("unsupported");
      callbacksRef.current.onListeningChange(false);
      return;
    }

    runIdRef.current += 1;
    const runId = runIdRef.current;
    activeRunRef.current = runId;
    lastFinalRef.current = "";

    if (!adapterRef.current) {
      adapterRef.current = new BrowserSpeechDictationAdapter();
    }

    setInterimTranscript("");
    setMicStatus("listening");
    callbacksRef.current.onListeningChange(true);

    try {
      adapterRef.current.start({
        onTranscript: (finalText, interimText) => {
          if (!mountedRef.current || activeRunRef.current !== runId) return;
          setInterimTranscript(interimText.trim());
          const delta = extractNewFinalUtterance(lastFinalRef.current, finalText);
          if (!delta) return;
          lastFinalRef.current = finalText;
          const intent = classifyReadyConfirmation(delta);
          callbacksRef.current.onIntent(intent, delta);
        },
        onError: (_message, errorCode) => {
          if (!mountedRef.current || activeRunRef.current !== runId) return;
          activeRunRef.current = null;
          setInterimTranscript("");
          if (errorCode === "not-allowed" || errorCode === "service-not-allowed") {
            setMicStatus("denied");
          } else if (errorCode === "no-speech") {
            setMicStatus("no-speech");
          } else {
            setMicStatus("error");
          }
          callbacksRef.current.onListeningChange(false);
        },
        onEnd: () => {
          if (!mountedRef.current || activeRunRef.current !== runId) return;
          activeRunRef.current = null;
          setInterimTranscript("");
          setMicStatus((prev) => (prev === "listening" ? "idle" : prev));
          callbacksRef.current.onListeningChange(false);
        },
      });
    } catch {
      if (!mountedRef.current || activeRunRef.current !== runId) return;
      activeRunRef.current = null;
      setInterimTranscript("");
      setMicStatus("denied");
      callbacksRef.current.onListeningChange(false);
    }
  }, []);

  const reset = useCallback(() => {
    stopListening(BrowserSpeechDictationAdapter.isSupported() ? "idle" : "unsupported");
  }, [stopListening]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      activeRunRef.current = null;
      adapterRef.current?.stop();
      adapterRef.current = null;
    };
  }, []);

  return {
    micStatus,
    interimTranscript,
    isListening: micStatus === "listening",
    isSupported: BrowserSpeechDictationAdapter.isSupported(),
    startListening,
    stopListening,
    reset,
  };
}
