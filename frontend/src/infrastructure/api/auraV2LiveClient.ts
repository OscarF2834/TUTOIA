import type {
  AuraV2LiveAcademicContextPreview,
  AuraV2LiveBackendStatus,
  AuraV2LiveMetrics,
} from "@/domain/models/auraV2Live";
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
  mock_mode: boolean;
  model: string;
  fallback_models: string[];
  voice: string;
  language: string;
  ws_path: string;
  api_key_configured: boolean;
}

interface BackendMetricsRaw {
  model_used?: string;
  voice_used?: string;
  academic_session_id?: string | null;
  context_prep_ms?: number | null;
  connection_ms?: number | null;
  first_audio_received_ms?: number | null;
  first_audio_played_ms?: number | null;
  turns_completed?: number;
  interruptions_count?: number;
  usage?: {
    prompt_tokens?: number;
    response_tokens?: number;
    total_tokens?: number;
    cached_tokens?: number;
    thoughts_tokens?: number;
  };
}

export interface LiveWsClientCallbacks {
  onReady: (modelUsed: string, voiceUsed: string, metrics: AuraV2LiveMetrics) => void;
  onAudioChunk: (base64Pcm: string, sampleRate: number) => void;
  onInputTranscript: (text: string, isFinal: boolean) => void;
  onOutputTranscript: (text: string, isFinal: boolean) => void;
  onInterrupted: (metrics: AuraV2LiveMetrics) => void;
  onTurnComplete: (metrics: AuraV2LiveMetrics) => void;
  onMetrics: (metrics: AuraV2LiveMetrics) => void;
  onError: (code: string, message: string) => void;
  onClose: (reason: string) => void;
}

export function mapLiveMetrics(raw?: BackendMetricsRaw | null): AuraV2LiveMetrics {
  return {
    modelUsed: raw?.model_used ?? "",
    voiceUsed: raw?.voice_used ?? "",
    academicSessionId: raw?.academic_session_id ?? null,
    contextPrepMs: raw?.context_prep_ms ?? null,
    connectionMs: raw?.connection_ms ?? null,
    firstAudioReceivedMs: raw?.first_audio_received_ms ?? null,
    firstAudioPlayedMs: raw?.first_audio_played_ms ?? null,
    turnsCompleted: raw?.turns_completed ?? 0,
    interruptionsCount: raw?.interruptions_count ?? 0,
    usage: {
      promptTokens: raw?.usage?.prompt_tokens ?? 0,
      responseTokens: raw?.usage?.response_tokens ?? 0,
      totalTokens: raw?.usage?.total_tokens ?? 0,
      cachedTokens: raw?.usage?.cached_tokens ?? 0,
      thoughtsTokens: raw?.usage?.thoughts_tokens ?? 0,
    },
  };
}

export async function fetchAuraV2LiveStatus(): Promise<AuraV2LiveBackendStatus> {
  const raw = await httpRequest<BackendLiveStatusRaw>("/api/v2/aura/live/status");
  return {
    enabled: raw.enabled,
    mockMode: raw.mock_mode,
    model: raw.model,
    fallbackModels: raw.fallback_models,
    voice: raw.voice,
    language: raw.language,
    wsPath: raw.ws_path,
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
    startPayload: { sessionId?: string | null; projectTitle?: string; contextSummary?: string },
  ): void {
    this.close();
    const url = buildAuraV2LiveWsUrl(wsPath);
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          type: "start",
          session_id: startPayload.sessionId?.trim() || undefined,
          project_title: startPayload.projectTitle?.trim() || undefined,
          context_summary: startPayload.contextSummary?.trim() || undefined,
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
        this.callbacks.onAudioChunk(
          String(msg.data || ""),
          Number(msg.sample_rate || 24000),
        );
      } else if (msgType === "input_transcript") {
        this.callbacks.onInputTranscript(String(msg.text || ""), Boolean(msg.is_final));
      } else if (msgType === "output_transcript") {
        this.callbacks.onOutputTranscript(String(msg.text || ""), Boolean(msg.is_final));
      } else if (msgType === "interrupted") {
        this.callbacks.onInterrupted(mapLiveMetrics(msg.metrics as BackendMetricsRaw));
      } else if (msgType === "turn_complete") {
        this.callbacks.onTurnComplete(mapLiveMetrics(msg.metrics as BackendMetricsRaw));
      } else if (msgType === "metrics") {
        this.callbacks.onMetrics(mapLiveMetrics(msg.metrics as BackendMetricsRaw));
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

  sendUserTurnEnd(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "user_turn_end" }));
    }
  }

  sendInterrupt(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "interrupt" }));
    }
  }

  sendPlaybackStarted(latencyMs: number | null): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: "playback_started",
          latency_ms: latencyMs,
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
