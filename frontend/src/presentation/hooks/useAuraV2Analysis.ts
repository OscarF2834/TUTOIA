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

export interface UseAuraV2AnalysisCallbacks {
  readonly onStart: () => void;
  readonly onCancel: () => void;
  readonly onSucceeded: () => void;
  readonly onFailed: (reason: string) => void;
  readonly onPlayScript: (
    scriptId: AuraV2ScriptId,
    params?: Readonly<Record<string, string>>,
    isSummary?: boolean,
  ) => void;
  readonly onStopSpeech: () => void;
}

export function useAuraV2Analysis(callbacks: UseAuraV2AnalysisCallbacks) {
  const [progress, setProgress] = useState<AuraV2AnalysisProgress | null>(null);
  const [analysisResult, setAnalysisResult] = useState<FdcDocumentResult | null>(null);
  const [completedDocId, setCompletedDocId] = useState<string | null>(null);
  const [metadataRecovering, setMetadataRecovering] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const mountedRef = useRef(true);
  const startedSpokenForRunRef = useRef<number | null>(null);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const announceCompletedWithMetadata = useCallback((doc: FdcDocumentResult) => {
    const safeTitle = sanitizeTitleForV2Speech(doc.project.title);
    if (!safeTitle) {
      callbacksRef.current.onPlayScript("ANALYSIS_COMPLETED_GENERIC", {}, true);
      return;
    }
    const safeNames = formatAuthorsForV2Speech(doc.project.authors);
    const params: Record<string, string> = { project_title: safeTitle };
    if (safeNames) params.student_names = safeNames;
    callbacksRef.current.onPlayScript("ANALYSIS_COMPLETED_WITH_METADATA", params, true);
  }, []);

  const fetchAndSetMetadata = useCallback(
    async (documentId: string, expectedRunId: number) => {
      setMetadataRecovering(true);
      try {
        const doc = await tutoiaApi.getFdcById(documentId, abortRef.current?.signal);
        if (!mountedRef.current || expectedRunId !== runIdRef.current) return;
        setAnalysisResult(doc);
        setMetadataRecovering(false);
        announceCompletedWithMetadata(doc);
      } catch (err) {
        if (!mountedRef.current || expectedRunId !== runIdRef.current) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setMetadataRecovering(false);
        callbacksRef.current.onPlayScript("ANALYSIS_COMPLETED_GENERIC", {}, true);
      }
    },
    [announceCompletedWithMetadata],
  );

  const startAnalysis = useCallback(
    async (file: File) => {
      if (abortRef.current) return;
      const runId = ++runIdRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      setAnalysisResult(null);
      setCompletedDocId(null);
      setProgress({
        analysisId: "",
        event: "document_received",
        label: "Enviando documento F-DC-125...",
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
          terminalError = detail || "Ocurrió un error durante el análisis del F-DC-125.";
        } else if (evt.event === "analysis_completed") {
          const docId = typeof evt.data.document_id === "string" ? evt.data.document_id : "";
          receivedDocId = docId || null;
        }
      };

      try {
        await tutoiaApi.streamFdcAnalysis(file, handleEvent, controller.signal);
        if (!mountedRef.current || runId !== runIdRef.current) return;
        abortRef.current = null;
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
          callbacksRef.current.onPlayScript("ANALYSIS_COMPLETED_GENERIC", {}, true);
        }
      } catch (err) {
        if (abortRef.current === controller) abortRef.current = null;
        if (!mountedRef.current || runId !== runIdRef.current) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        callbacksRef.current.onStopSpeech();
        const message =
          err instanceof ApiHttpError
            ? err.detail
            : err instanceof Error
              ? err.message
              : "No fue posible completar el análisis documental.";
        callbacksRef.current.onFailed(message);
      }
    },
    [fetchAndSetMetadata],
  );

  const cancelAnalysis = useCallback(() => {
    runIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setProgress(null);
    callbacksRef.current.onStopSpeech();
    callbacksRef.current.onCancel();
  }, []);

  const retryMetadata = useCallback(() => {
    if (!completedDocId || metadataRecovering) return;
    const runId = ++runIdRef.current;
    void fetchAndSetMetadata(completedDocId, runId);
  }, [completedDocId, fetchAndSetMetadata, metadataRecovering]);

  const resetAnalysis = useCallback(() => {
    runIdRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setProgress(null);
    setAnalysisResult(null);
    setCompletedDocId(null);
    setMetadataRecovering(false);
  }, []);

  return {
    progress,
    analysisResult,
    completedDocId,
    metadataRecovering,
    startAnalysis,
    cancelAnalysis,
    retryMetadata,
    resetAnalysis,
  };
}
