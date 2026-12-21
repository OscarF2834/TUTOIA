import type { AuraV2SseEvent, AuraV2SseEventType } from "@/domain/models/auraV2";

const VALID_EVENTS: ReadonlySet<string> = new Set<AuraV2SseEventType>([
  "document_received",
  "validation_started",
  "validation_completed",
  "extraction_started",
  "extraction_completed",
  "analysis_started",
  "analysis_completed",
  "analysis_error",
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuraV2SseParser {
  feed(chunk: string): void;
  flush(): void;
  hasReceivedTerminal(): boolean;
  getReceivedCount(): number;
}

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

function parseRawEventBlock(block: string): AuraV2SseEvent | null {
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;

  const parsed = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
  const eventType = typeof parsed.event === "string" ? parsed.event : "";
  const eventId = typeof parsed.event_id === "string" ? parsed.event_id : "";
  const analysisId = typeof parsed.analysis_id === "string" ? parsed.analysis_id : "";
  const seq = typeof parsed.seq === "number" ? parsed.seq : Number.NaN;
  const timestamp = typeof parsed.timestamp === "string" ? parsed.timestamp : "";
  const messageCode = typeof parsed.message_code === "string" ? parsed.message_code : "";

  if (!VALID_EVENTS.has(eventType) || !eventId || !analysisId || !Number.isFinite(seq)) {
    throw new Error("Se recibió un evento de análisis con formato inválido.");
  }

  const rawData = parsed.data;
  const data =
    rawData && typeof rawData === "object" && !Array.isArray(rawData)
      ? (rawData as Record<string, unknown>)
      : {};

  if (eventType === "analysis_completed") {
    if (!isValidUuid(data.document_id) || !isValidUuid(data.project_id)) {
      throw new Error("El resultado del análisis no contiene identificadores válidos.");
    }
  }

  return {
    analysisId,
    eventId,
    event: eventType as AuraV2SseEventType,
    seq,
    timestamp,
    messageCode,
    data,
  };
}

export function createAuraV2SseParser(onEvent: (event: AuraV2SseEvent) => void): AuraV2SseParser {
  let buffer = "";
  let expectedAnalysisId: string | null = null;
  let lastSeq = 0;
  let terminalReceived = false;
  let receivedCount = 0;
  const seenIds = new Set<string>();

  const processBlock = (block: string) => {
    const trimmed = block.trim();
    if (!trimmed || terminalReceived) return;
    const evt = parseRawEventBlock(trimmed);
    if (!evt) return;

    if (expectedAnalysisId === null) {
      expectedAnalysisId = evt.analysisId;
    } else if (evt.analysisId !== expectedAnalysisId) {
      throw new Error("Se recibió un evento inconsistente de otro análisis.");
    }

    if (seenIds.has(evt.eventId) || evt.seq <= lastSeq) return;

    seenIds.add(evt.eventId);
    lastSeq = evt.seq;
    receivedCount += 1;

    if (evt.event === "analysis_completed" || evt.event === "analysis_error") {
      terminalReceived = true;
    }
    onEvent(evt);
  };

  const drainBuffer = () => {
    const boundaryRe = /\r?\n\r?\n/;
    let match = boundaryRe.exec(buffer);
    while (match !== null && !terminalReceived) {
      const block = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      processBlock(block);
      match = boundaryRe.exec(buffer);
    }
  };

  return {
    feed(chunk: string) {
      if (terminalReceived) return;
      buffer += chunk;
      drainBuffer();
    },
    flush() {
      if (terminalReceived) return;
      drainBuffer();
      if (!terminalReceived && buffer.trim()) {
        processBlock(buffer);
        buffer = "";
      }
    },
    hasReceivedTerminal() {
      return terminalReceived;
    },
    getReceivedCount() {
      return receivedCount;
    },
  };
}
