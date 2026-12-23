import type {
  AuraV2LiveAcademicContextPreview,
  AuraV2LiveBackendStatus,
  AuraV2LiveMetrics,
  AuraV2LiveNativeStage,
  AuraV2LiveUserIntent,
} from "@/domain/models/auraV2Live";
import type { LiveTranscriptMode } from "@/domain/rules/auraV2LiveTranscript";
import { httpRequest } from "@/infrastructure/api/httpClient";

interface BackendLiveContextRaw {
  session_id: string;
  document_id: string;
  project_title: string;
  authors_greeting: string;
  jury_profile: string;
  state: string;
  active_question_index: number;
  total_questions: number;
  active_thematic_axis: string;
  active_question_text: string;
  active_source_section: string;
  is_follow_up: boolean;
  history_turns_count: number;
  prep_latency_ms: number;
}

interface BackendLiveStatusRaw {
  enabled: boolean;
  native_enabled?: boolean;
  mock_mode: boolean;
  model: string;
  fallback_models: string[];
  voice: string;
  language: string;
  ws_path: string;
  max_duration_seconds?: number;
  silence_duration_ms?: number;
  api_key_configured: boolean;
}

interface BackendLatencyStatsRaw {
  count?: number;
  avg_ms?: number | null;
  p50_ms?: number | null;
  p95_ms?: number | null;
}

interface BackendUsageRaw {
  prompt_tokens?: number;
  response_tokens?: number;
  total_tokens?: number;
  cached_tokens?: number;
  thoughts_tokens?: number;
}

interface BackendMetricsRaw {
  model_used?: string;
  voice_used?: string;
  academic_session_id?: string | null;
  context_prep_ms?: number | null;
  connection_ms?: number | null;
  first_audio_received_ms?: number | null;
  first_audio_played_ms?: number | null;
  received_latency_stats?: BackendLatencyStatsRaw;
  played_latency_stats?: BackendLatencyStatsRaw;
  user_turns_count?: number;
  aura_turns_count?: number;
  provider_turn_events?: number;
  turns_completed?: number;
  interruptions_count?: number;
  usage_mode?: string;
  last_usage?: BackendUsageRaw;
  usage?: BackendUsageRaw;
}

export interface LiveWsClientCallbacks {
  onReady: (modelUsed: string, voiceUsed: string, metrics: AuraV2LiveMetrics) => void;
  onAudioChunk: (base64Pcm: string, sampleRate: number, turnId: number | null) => void;
  onInputTranscript: (text: string, isFinal: boolean, mode: LiveTranscriptMode) => void;
  onOutputTranscript: (text: string, isFinal: boolean, mode: LiveTranscriptMode) => void;
  onInterrupted: (metrics: AuraV2LiveMetrics) => void;
  onTurnComplete: (metrics: AuraV2LiveMetrics) => void;
  onMetrics: (metrics: AuraV2LiveMetrics) => void;
  onStageUpdated?: (stage: AuraV2LiveNativeStage, metrics: AuraV2LiveMetrics) => void;
  onUserIntent?: (
    intent: AuraV2LiveUserIntent,
    stage: AuraV2LiveNativeStage,
    transcript: string,
  ) => void;
  onContextRequiresReconnect?: (stage: AuraV2LiveNativeStage, reason: string) => void;
  onSessionExpired?: (reason: string, message: string) => void;
  onError: (code: string, message: string) => void;
  onClose: (reason: string) => void;
}

function mapUsage(raw?: BackendUsageRaw) {
  return {
    promptTokens: raw?.prompt_tokens ?? 0,
    responseTokens: raw?.response_tokens ?? 0,
    totalTokens: raw?.total_tokens ?? 0,
    cachedTokens: raw?.cached_tokens ?? 0,
    thoughtsTokens: raw?.thoughts_tokens ?? 0,
  };
}

function mapLatencyStats(raw?: BackendLatencyStatsRaw) {
  return {
    count: raw?.count ?? 0,
    avgMs: raw?.avg_ms ?? null,
    p50Ms: raw?.p50_ms ?? null,
    p95Ms: raw?.p95_ms ?? null,
  };
}

export function mapLiveMetrics(raw?: BackendMetricsRaw | null): AuraV2LiveMetrics {
  const auraTurns = raw?.aura_turns_count ?? raw?.turns_completed ?? 0;
  return {
    modelUsed: raw?.model_used ?? "",
    voiceUsed: raw?.voice_used ?? "",
    academicSessionId: raw?.academic_session_id ?? null,
    contextPrepMs: raw?.context_prep_ms ?? null,
    connectionMs: raw?.connection_ms ?? null,
    firstAudioReceivedMs: raw?.first_audio_received_ms ?? null,
    firstAudioPlayedMs: raw?.first_audio_played_ms ?? null,
    receivedLatencyStats: mapLatencyStats(raw?.received_latency_stats),
    playedLatencyStats: mapLatencyStats(raw?.played_latency_stats),
    userTurnsCount: raw?.user_turns_count ?? 0,
    auraTurnsCount: auraTurns,
    providerTurnEvents: raw?.provider_turn_events ?? 0,
    turnsCompleted: auraTurns,
    interruptionsCount: raw?.interruptions_count ?? 0,
    usageMode: raw?.usage_mode ?? "unknown",
    lastUsage: mapUsage(raw?.last_usage),
    usage: mapUsage(raw?.usage),
  };
}

export async function fetchAuraV2LiveStatus(): Promise<AuraV2LiveBackendStatus> {
  const raw = await httpRequest<BackendLiveStatusRaw>("/api/v2/aura/live/status");
  return {
    enabled: raw.enabled,
    nativeEnabled: Boolean(raw.native_enabled),
    mockMode: raw.mock_mode,
    model: raw.model,
    fallbackModels: raw.fallback_models,
    voice: raw.voice,
    language: raw.language,
    wsPath: raw.ws_path,
    maxDurationSeconds: Number(raw.max_duration_seconds ?? 180),
    silenceDurationMs: Number(raw.silence_duration_ms ?? 1800),
    apiKeyConfigured: raw.api_key_configured,
  };
}

export async function fetchAuraV2LiveAcademicContext(
  sessionId: string,
): Promise<AuraV2LiveAcademicContextPreview> {
  const raw = await httpRequest<BackendLiveContextRaw>(
    `/api/v2/aura/live/context/${encodeURIComponent(sessionId)}`,
  );
  return {
    sessionId: raw.session_id,
    documentId: raw.document_id,
    projectTitle: raw.project_title,
    authorsGreeting: raw.authors_greeting,
    juryProfile: raw.jury_profile,
    state: raw.state,
    activeQuestionIndex: raw.active_question_index,
    totalQuestions: raw.total_questions,
    activeThematicAxis: raw.active_thematic_axis,
    activeQuestionText: raw.active_question_text,
    activeSourceSection: raw.active_source_section,
    isFollowUp: raw.is_follow_up,
    historyTurnsCount: raw.history_turns_count,
    prepLatencyMs: raw.prep_latency_ms,
  };
}

export function buildAuraV2LiveWsUrl(wsPath = "/api/v2/aura/live/ws"): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const normalized = wsPath.startsWith("/") ? wsPath : `/${wsPath}`;
  return `${proto}//${window.location.host}${normalized}`;
}

export class AuraV2LiveWsClient {
  private ws: WebSocket | null = null;
  private readonly callbacks: LiveWsClientCallbacks;

  constructor(callbacks: LiveWsClientCallbacks) {
    this.callbacks = callbacks;
  }

  connect(
    wsPath: string,
    startPayload: {
      mode?: "lab" | "native";
      stage?: AuraV2LiveNativeStage;
      documentId?: string | null;
      sessionId?: string | null;
      projectTitle?: string;
      contextSummary?: string;
      triggerPrompt?: boolean;
    },
  ): void {
    this.close();
    const url = buildAuraV2LiveWsUrl(wsPath);
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: "start",
          mode: startPayload.mode ?? "lab",
          stage: startPayload.stage ?? undefined,
          document_id: startPayload.documentId?.trim() || undefined,
          session_id: startPayload.sessionId?.trim() || undefined,
          project_title: startPayload.projectTitle?.trim() || undefined,
          context_summary: startPayload.contextSummary?.trim() || undefined,
          trigger_prompt: startPayload.triggerPrompt,
        }),
      );
    };

    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const msgType = String(msg.type || "");
      if (msgType === "ready") {
        this.callbacks.onReady(
          String(msg.model_used || ""),
          String(msg.voice_used || ""),
          mapLiveMetrics(msg.metrics as BackendMetricsRaw),
        );
      } else if (msgType === "audio_chunk") {
        const rawTurn = msg.turn_id;
        this.callbacks.onAudioChunk(
          String(msg.data || ""),
          Number(msg.sample_rate || 24000),
          typeof rawTurn === "number" ? rawTurn : null,
        );
      } else if (msgType === "input_transcript") {
        const mode = (msg.mode as LiveTranscriptMode | undefined) ?? (msg.is_final ? "final" : "delta");
        this.callbacks.onInputTranscript(String(msg.text || ""), Boolean(msg.is_final), mode);
      } else if (msgType === "output_transcript") {
        const mode = (msg.mode as LiveTranscriptMode | undefined) ?? "delta";
        this.callbacks.onOutputTranscript(String(msg.text || ""), Boolean(msg.is_final), mode);
      } else if (msgType === "interrupted") {
        this.callbacks.onInterrupted(mapLiveMetrics(msg.metrics as BackendMetricsRaw));
      } else if (msgType === "turn_complete") {
        this.callbacks.onTurnComplete(mapLiveMetrics(msg.metrics as BackendMetricsRaw));
      } else if (msgType === "metrics") {
        this.callbacks.onMetrics(mapLiveMetrics(msg.metrics as BackendMetricsRaw));
      } else if (msgType === "stage_updated") {
        this.callbacks.onStageUpdated?.(
          String(msg.stage || "WELCOME") as AuraV2LiveNativeStage,
          mapLiveMetrics(msg.metrics as BackendMetricsRaw),
        );
      } else if (msgType === "user_intent") {
        this.callbacks.onUserIntent?.(
          String(msg.intent || "") as AuraV2LiveUserIntent,
          String(msg.stage || "WELCOME") as AuraV2LiveNativeStage,
          String(msg.transcript || ""),
        );
      } else if (msgType === "context_update_requires_reconnect") {
        this.callbacks.onContextRequiresReconnect?.(
          String(msg.stage || "WELCOME") as AuraV2LiveNativeStage,
          String(msg.reason || "provider_context_update_unsupported"),
        );
      } else if (msgType === "session_expired") {
        this.callbacks.onSessionExpired?.(
          String(msg.reason || "MAX_DURATION_REACHED"),
          String(
            msg.message ||
              "La conexión en vivo alcanzó el límite de tiempo. Tu progreso académico se conserva.",
          ),
        );
      } else if (msgType === "error") {
        this.callbacks.onError(
          String(msg.code || "LIVE_ERROR"),
          String(msg.message || "Error en la sesión Live."),
        );
      }
    };

    socket.onerror = () => {
      this.callbacks.onError(
        "WS_CONNECTION_ERROR",
        "No fue posible mantener la conexión WebSocket con el laboratorio AURA Live.",
      );
    };

    socket.onclose = (event) => {
      if (this.ws === socket) {
        this.ws = null;
      }
      this.callbacks.onClose(event.reason || "Sesión finalizada.");
    };
  }

  sendAudioChunk(base64Pcm16k: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "audio_chunk", data: base64Pcm16k }));
    }
  }

  sendTextTurn(text: string): void {
    const clean = text.trim();
    if (clean && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "text_turn", text: clean }));
    }
  }

  sendUpdateStage(payload: {
    stage: AuraV2LiveNativeStage;
    documentId?: string | null;
    sessionId?: string | null;
    triggerPrompt?: boolean;
  }): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(
      JSON.stringify({
        type: "update_stage",
        stage: payload.stage,
        document_id: payload.documentId?.trim() || undefined,
        session_id: payload.sessionId?.trim() || undefined,
        trigger_prompt: payload.triggerPrompt ?? true,
      }),
    );
    return true;
  }

  sendUserTurnEnd(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "user_turn_end" }));
    }
  }

  sendAudioStreamEnd(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "audio_stream_end" }));
    }
  }

  sendInterrupt(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "interrupt" }));
    }
  }

  sendPlaybackStarted(
    turnId: number | null,
    playDelayMs: number | null,
    fallbackLatencyMs: number | null = null,
  ): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: "playback_started",
          turn_id: turnId,
          play_delay_ms: playDelayMs,
          latency_ms: fallbackLatencyMs,
        }),
      );
    }
  }

  close(): void {
    if (!this.ws) return;
    const socket = this.ws;
    this.ws = null;
    try {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "stop" }));
      }
      socket.close(1000, "Client ended session");
    } catch {
      // Ignorar errores al cerrar
    }
  }
}
