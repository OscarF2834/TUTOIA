import { useCallback, useEffect, useRef, useState } from "react";
import type {
  DefenseSession,
  SynthesizedSpeechPayload,
  VoicePlaybackInfo,
} from "@/domain/models/defense";
import { classifyVoiceEngine } from "@/domain/rules/defenseRules";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import { AuraAudioPlayerAdapter } from "@/infrastructure/audio/AuraAudioPlayerAdapter";
import {
  InteractiveMicRecorderAdapter,
  type MicTelemetryFrame,
} from "@/infrastructure/audio/InteractiveMicRecorderAdapter";

export const IDLE_DEFENSE_TELEMETRY: MicTelemetryFrame = {
  audioLevel: 0,
  frequencyBins: new Array<number>(28).fill(0),
  elapsedSeconds: 0,
  hasSpoken: false,
  silenceCountdownMs: null,
};

export interface UseDefenseAudioOptions {
  onAudioReady: (sessionId: string, blob: Blob, filename: string) => void;
  onAudioError: (message: string) => void;
  onSpeechFinished?: (session: DefenseSession) => void;
}

const MAX_CACHED_PROMPTS = 20;

export function useDefenseAudio({
  onAudioReady,
  onAudioError,
  onSpeechFinished,
}: UseDefenseAudioOptions) {
  const [isLoadingSpeech, setIsLoadingSpeech] = useState(false);
  const [isAuraSpeaking, setIsAuraSpeaking] = useState(false);
  const [needsPlayGesture, setNeedsPlayGesture] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [autoSubmitOnSilence, setAutoSubmitOnSilence] = useState(true);
  const [voiceInfo, setVoiceInfo] = useState<VoicePlaybackInfo | null>(null);
  const [telemetry, setTelemetry] = useState<MicTelemetryFrame>(IDLE_DEFENSE_TELEMETRY);

  const playerRef = useRef<AuraAudioPlayerAdapter | null>(null);
  const recorderRef = useRef<InteractiveMicRecorderAdapter | null>(null);
  const audioCacheRef = useRef<Map<string, SynthesizedSpeechPayload>>(new Map());
  const mountedRef = useRef(true);
  const speakRunRef = useRef(0);
  const lastSpokenKeyRef = useRef<string | null>(null);
  const autoSubmitRef = useRef(true);
  const callbacksRef = useRef({ onAudioReady, onAudioError, onSpeechFinished });

  if (!playerRef.current) playerRef.current = new AuraAudioPlayerAdapter();
  if (!recorderRef.current) recorderRef.current = new InteractiveMicRecorderAdapter();
  autoSubmitRef.current = autoSubmitOnSilence;
  callbacksRef.current = { onAudioReady, onAudioError, onSpeechFinished };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      playerRef.current?.dispose();
      recorderRef.current?.dispose();
    };
  }, []);

  const startMic = useCallback(async (sessionId: string) => {
    const recorder = recorderRef.current;
    if (!recorder || !mountedRef.current) return;
    await recorder.start(
      {
        onFrame: (frame) => {
          if (mountedRef.current) setTelemetry(frame);
        },
        onAudioReady: (blob, filename) => {
          if (!mountedRef.current) return;
          setIsRecording(false);
          callbacksRef.current.onAudioReady(sessionId, blob, filename);
        },
        onError: (msg) => {
          if (!mountedRef.current) return;
          setIsRecording(false);
          callbacksRef.current.onAudioError(msg);
        },
      },
      autoSubmitRef.current,
    );
    if (mountedRef.current && recorder.isRecording) setIsRecording(true);
  }, []);

  const speakPrompt = useCallback(
    async (targetSession: DefenseSession, autoListenAfter: boolean, allowRepeat = false) => {
      const player = playerRef.current;
      const recorder = recorderRef.current;
      if (!player || !recorder) return;

      const promptText = targetSession.activeQuestionText.trim();
      if (!promptText) return;

      const spokenKey = `${targetSession.sessionId}:${targetSession.turns.length}:${targetSession.state}:${promptText}`;
      if (!allowRepeat && lastSpokenKeyRef.current === spokenKey) {
        return;
      }
      lastSpokenKeyRef.current = spokenKey;

      recorder.cancel();
      setIsRecording(false);
      const runId = ++speakRunRef.current;
      const cacheKey = `${targetSession.sessionId}:${promptText}`;
      const cachedPayload = audioCacheRef.current.get(cacheKey);
      setIsLoadingSpeech(!cachedPayload);
      setIsAuraSpeaking(Boolean(cachedPayload));
      setNeedsPlayGesture(false);

      const applyVoicePayload = (payload: SynthesizedSpeechPayload) => {
        if (!mountedRef.current || runId !== speakRunRef.current) return;
        setVoiceInfo({
          engine: classifyVoiceEngine(payload.modelUsed),
          modelUsed: payload.modelUsed,
          fallbackReason: payload.fallbackReason,
        });
      };

      const fetchPromptAudio = async (): Promise<Blob> => {
        if (cachedPayload) {
          applyVoicePayload(cachedPayload);
          return cachedPayload.blob;
        }
        const payload = await tutoiaApi.synthesizeSpeech(targetSession.sessionId, promptText);
        if (audioCacheRef.current.size >= MAX_CACHED_PROMPTS) {
          const oldestKey = audioCacheRef.current.keys().next().value;
          if (oldestKey !== undefined) audioCacheRef.current.delete(oldestKey);
        }
        audioCacheRef.current.set(cacheKey, payload);
        applyVoicePayload(payload);
        return payload.blob;
      };

      const outcome = await player.playPrompt(
        fetchPromptAudio,
        promptText,
        (audioLevel, frequencyBins) => {
          if (!mountedRef.current || runId !== speakRunRef.current) return;
          setTelemetry({ ...IDLE_DEFENSE_TELEMETRY, audioLevel, frequencyBins });
        },
        () => {
          if (!mountedRef.current || runId !== speakRunRef.current) return;
          setIsLoadingSpeech(false);
          setIsAuraSpeaking(true);
        },
      );

      if (!mountedRef.current || runId !== speakRunRef.current) return;
      setIsLoadingSpeech(false);
      setIsAuraSpeaking(false);
      if (outcome === "web-speech") {
        setVoiceInfo({
          engine: "browser",
          modelUsed: "browser-speech-synthesis",
          fallbackReason: "browser_fallback",
        });
      }
      if (outcome === "blocked") {
        lastSpokenKeyRef.current = null;
        setNeedsPlayGesture(true);
        return;
      }

      callbacksRef.current.onSpeechFinished?.(targetSession);
      if (autoListenAfter && targetSession.state !== "COMPLETED") {
        await startMic(targetSession.sessionId);
      }
    },
    [startMic],
  );

  const stopAll = useCallback(() => {
    lastSpokenKeyRef.current = null;
    speakRunRef.current += 1;
    recorderRef.current?.cancel();
    playerRef.current?.stop();
    setIsRecording(false);
    setIsLoadingSpeech(false);
    setIsAuraSpeaking(false);
    setNeedsPlayGesture(false);
    setTelemetry(IDLE_DEFENSE_TELEMETRY);
  }, []);

  const toggleAutoSubmit = useCallback(() => {
    setAutoSubmitOnSilence((prev) => {
      const next = !prev;
      recorderRef.current?.setAutoSubmitOnSilence(next);
      setTelemetry((cur) => ({ ...cur, silenceCountdownMs: null }));
      return next;
    });
  }, []);

  return {
    isLoadingSpeech,
    isAuraSpeaking,
    needsPlayGesture,
    isRecording,
    autoSubmitOnSilence,
    voiceInfo,
    clearVoiceInfo: () => setVoiceInfo(null),
    telemetry,
    unlockAudio: () => void playerRef.current?.unlock(),
    stopAll,
    speakPrompt,
    startMic: (sessionId: string) => {
      void playerRef.current?.unlock();
      speakRunRef.current += 1;
      playerRef.current?.stop();
      setIsLoadingSpeech(false);
      setIsAuraSpeaking(false);
      void startMic(sessionId);
    },
    stopAndSubmitMic: () => {
      void playerRef.current?.unlock();
      recorderRef.current?.finishAndSubmit();
    },
    restartMic: () => recorderRef.current?.restart(),
    toggleAutoSubmit,
  };
}
