import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AuraV2AnalysisProgress,
  AuraV2ScriptId,
  AuraV2SseEvent,
} from "@/domain/models/auraV2";
import type { FdcDocumentResult } from "@/domain/models/fdc";
import {
  AURA_V2_SSE_LABELS,
  formatAuthorsForV2Speech,
  sanitizeTitleForV2Speech,
} from "@/domain/rules/auraV2Scripts";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";

export type MetadataLoadStatus = "idle" | "loading" | "ready" | "error";

export interface UseAuraV2AnalysisCallbacks {
  readonly onStart: () => void;
  readonly onCancel: () => void;
  readonly onSucceeded: () => void;
  readonly onFailed: (reason: string) => void;
  readonly onPlayScript: (
    scriptId: AuraV2ScriptId,
    params?: Readonly<Record<string, string>>,
    isSummary?: boolean,
    readyDoc?: FdcDocumentResult | null,
  ) => void;
  readonly onStopSpeech: () => void;
}

export function buildCompletedSpeechRequest(doc: FdcDocumentResult | null): {
  scriptId: AuraV2ScriptId;
  params: Record<string, string>;
} {
  if (!doc) return { scriptId: "ANALYSIS_COMPLETED_GENERIC", params: {} };
  const safeTitle = sanitizeTitleForV2Speech(doc.project.title);
  if (!safeTitle) return { scriptId: "ANALYSIS_COMPLETED_GENERIC", params: {} };
  const params: Record<string, string> = { project_title: safeTitle };
  const safeNames = formatAuthorsForV2Speech(doc.project.authors);
  if (safeNames) params.student_names = safeNames;
  return { scriptId: "ANALYSIS_COMPLETED_WITH_METADATA", params };
}

export function buildReadyConfirmationSpeechRequest(doc: FdcDocumentResult | null): {
  scriptId: AuraV2ScriptId;
  params: Record<string, string>;
} {
  const safeNames = doc ? formatAuthorsForV2Speech(doc.project.authors) : null;
  const params: Record<string, string> = safeNames ? { student_names: safeNames } : {};
  return { scriptId: "ASK_READY_CONFIRMATION", params };
}

export function useAuraV2Analysis(callbacks: UseAuraV2AnalysisCallbacks) {
  const [progress, setProgress] = useState<AuraV2AnalysisProgress | null>(null);
  const [analysisResult, setAnalysisResult] = useState<FdcDocumentResult | null>(null);
  const [completedDocId, setCompletedDocId] = useState<string | null>(null);
  const [metadataStatus, setMetadataStatus] = useState<MetadataLoadStatus>("idle");

  const streamAbortRef = useRef<AbortController | null>(null);
  const metadataAbortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const mountedRef = useRef(true);
  const startedSpokenForRunRef = useRef<number | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const abortAllRequests = useCallback(() => {
    runIdRef.current += 1;
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
    if (metadataAbortRef.current) {
      metadataAbortRef.current.abort();
      metadataAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortAllRequests();
    };
  }, [abortAllRequests]);

  const fetchAndSetMetadata = useCallback(async (documentId: string, expectedRunId: number) => {
    metadataAbortRef.current?.abort();
    const controller = new AbortController();
    metadataAbortRef.current = controller;
    setMetadataStatus("loading");
    try {
      const doc = await tutoiaApi.getFdcById(documentId, controller.signal);
      if (metadataAbortRef.current === controller) metadataAbortRef.current = null;
      if (!mountedRef.current || expectedRunId !== runIdRef.current) return;
      setAnalysisResult(doc);
      setMetadataStatus("ready");
      const speech = buildCompletedSpeechRequest(doc);
      callbacksRef.current.onPlayScript(speech.scriptId, speech.params, true, doc);
    } catch (err) {
      if (metadataAbortRef.current === controller) metadataAbortRef.current = null;
      if (!mountedRef.current || expectedRunId !== runIdRef.current) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      setMetadataStatus("error");
      callbacksRef.current.onPlayScript("ANALYSIS_COMPLETED_GENERIC", {}, true);
    }
  }, []);

  const startAnalysis = useCallback(
    async (file: File) => {
      if (streamAbortRef.current) return;
      metadataAbortRef.current?.abort();
      metadataAbortRef.current = null;

      const runId = ++runIdRef.current;
      const controller = new AbortController();
      streamAbortRef.current = controller;
      setAnalysisResult(null);
      setCompletedDocId(null);
      setMetadataStatus("idle");
      setProgress({
        analysisId: "",
        event: "document_received",
        label: "Enviando tu documento...",
      });
      callbacksRef.current.onStopSpeech();
      callbacksRef.current.onStart();

      let terminalError: string | null = null;
      let receivedDocId: string | null = null;

      const handleEvent = (evt: AuraV2SseEvent) => {
        if (!mountedRef.current || runId !== runIdRef.current) return;
        setProgress({
          analysisId: evt.analysisId,
          event: evt.event,
          label: AURA_V2_SSE_LABELS[evt.event],
        });
        if (evt.event === "analysis_started" && startedSpokenForRunRef.current !== runId) {
          startedSpokenForRunRef.current = runId;
          callbacksRef.current.onPlayScript("ANALYSIS_STARTED", {}, false);
        } else if (evt.event === "analysis_error") {
          const detail = typeof evt.data.detail === "string" ? evt.data.detail : "";
          terminalError = detail || "Ocurrió un error durante la revisión del F-DC-125.";
        } else if (evt.event === "analysis_completed") {
          const docId = typeof evt.data.document_id === "string" ? evt.data.document_id : "";
          receivedDocId = docId || null;
        }
      };

      try {
        await tutoiaApi.streamFdcAnalysis(file, handleEvent, controller.signal);
        if (streamAbortRef.current === controller) streamAbortRef.current = null;
        if (!mountedRef.current || runId !== runIdRef.current) return;

        if (terminalError) {
          callbacksRef.current.onStopSpeech();
          callbacksRef.current.onFailed(terminalError);
          return;
        }
        callbacksRef.current.onStopSpeech();
        callbacksRef.current.onSucceeded();
        if (receivedDocId) {
          setCompletedDocId(receivedDocId);
          await fetchAndSetMetadata(receivedDocId, runId);
        } else {
          setMetadataStatus("error");
          callbacksRef.current.onPlayScript("ANALYSIS_COMPLETED_GENERIC", {}, true);
        }
      } catch (err) {
        if (streamAbortRef.current === controller) streamAbortRef.current = null;
        if (!mountedRef.current || runId !== runIdRef.current) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        callbacksRef.current.onStopSpeech();
        const message =
          err instanceof ApiHttpError
            ? err.detail
            : err instanceof Error
              ? err.message
              : "No fue posible completar la revisión del documento.";
        callbacksRef.current.onFailed(message);
      }
    },
    [fetchAndSetMetadata],
  );

  const cancelAnalysis = useCallback(() => {
    abortAllRequests();
    setProgress(null);
    setMetadataStatus("idle");
    callbacksRef.current.onStopSpeech();
    callbacksRef.current.onCancel();
  }, [abortAllRequests]);

  const retryMetadata = useCallback(() => {
    if (!completedDocId || metadataStatus === "loading") return;
    const runId = ++runIdRef.current;
    void fetchAndSetMetadata(completedDocId, runId);
  }, [completedDocId, fetchAndSetMetadata, metadataStatus]);

  const resetAnalysis = useCallback(() => {
    abortAllRequests();
    setProgress(null);
    setAnalysisResult(null);
    setCompletedDocId(null);
    setMetadataStatus("idle");
  }, [abortAllRequests]);

  return {
    progress,
    analysisResult,
    completedDocId,
    metadataStatus,
    startAnalysis,
    cancelAnalysis,
    retryMetadata,
    resetAnalysis,
  };
}
