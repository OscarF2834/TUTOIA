import { useCallback, useEffect, useRef, useState } from "react";
import type { ActaExportFormat } from "@/domain/models/defense";
import type { FdcType } from "@/domain/models/fdc";
import type {
  ConcordanceReport,
  CreateHumanEvaluationPayload,
  DefenseHistoryItem,
  HistoryFdcFilter,
  HistoryStateFilter,
  HumanJuryEvaluation,
} from "@/domain/models/validation";
import { mapValidationApiError } from "@/domain/rules/validationRules";
import { ApiHttpError } from "@/infrastructure/api/httpClient";
import { tutoiaApi } from "@/infrastructure/api/TutoiaApiFacade";
import { triggerBrowserFileDownload } from "@/infrastructure/files/browserDownloadAdapter";

function extractValidationError(err: unknown): string {
  if (err instanceof ApiHttpError) return mapValidationApiError(err.status, err.detail, err.code);
  return err instanceof Error
    ? err.message
    : "No fue posible completar la operación en Validación Docente.";
}

export function useValidationDashboard(initialEvaluateSessionId?: string | null) {
  const [historyItems, setHistoryItems] = useState<DefenseHistoryItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [concordance, setConcordance] = useState<ConcordanceReport | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [fdcFilter, setFdcFilter] = useState<HistoryFdcFilter>("ALL");
  const [stateFilter, setStateFilter] = useState<HistoryStateFilter>("ALL");

  const [isLoadingHistory, setIsLoadingHistory] = useState(true);
  const [isLoadingConcordance, setIsLoadingConcordance] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [downloadingActaKey, setDownloadingActaKey] = useState<string | null>(null);
  const [isExportingCsv, setIsExportingCsv] = useState(false);

  const [activeEvaluationItem, setActiveEvaluationItem] = useState<DefenseHistoryItem | null>(null);
  const [existingEvaluations, setExistingEvaluations] = useState<HumanJuryEvaluation[]>([]);
  const [isLoadingEvaluations, setIsLoadingEvaluations] = useState(false);
  const [isSubmittingEvaluation, setIsSubmittingEvaluation] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const autoOpenedSessionRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchQuery.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const resolvedFdcType: FdcType | undefined = fdcFilter === "ALL" ? undefined : fdcFilter;

  const fetchHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    setErrorMessage(null);
    try {
      const page = await tutoiaApi.listHistory({
        fdcType: resolvedFdcType,
        state: stateFilter === "COMPLETED" ? "COMPLETED" : undefined,
        q: debouncedQuery || undefined,
        limit: 100,
        offset: 0,
      });
      if (!mountedRef.current) return;
      const filteredItems =
        stateFilter === "IN_PROGRESS"
          ? page.items.filter((item) => item.state !== "COMPLETED")
          : page.items;
      setHistoryItems(filteredItems);
      setHistoryTotal(stateFilter === "IN_PROGRESS" ? filteredItems.length : page.total);
    } catch (err) {
      if (mountedRef.current) setErrorMessage(extractValidationError(err));
    } finally {
      if (mountedRef.current) setIsLoadingHistory(false);
    }
  }, [debouncedQuery, resolvedFdcType, stateFilter]);

  const fetchConcordance = useCallback(async () => {
    setIsLoadingConcordance(true);
    try {
      const report = await tutoiaApi.getConcordanceReport(resolvedFdcType);
      if (mountedRef.current) setConcordance(report);
    } catch (err) {
      if (mountedRef.current) setErrorMessage(extractValidationError(err));
    } finally {
      if (mountedRef.current) setIsLoadingConcordance(false);
    }
  }, [resolvedFdcType]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  useEffect(() => {
    void fetchConcordance();
  }, [fetchConcordance]);

  const openEvaluationModal = useCallback(async (item: DefenseHistoryItem) => {
    setActiveEvaluationItem(item);
    setExistingEvaluations([]);
    setModalError(null);
    setIsLoadingEvaluations(true);
    try {
      const evaluations = await tutoiaApi.listHumanEvaluations(item.sessionId);
      if (mountedRef.current) setExistingEvaluations(evaluations);
    } catch (err) {
      if (mountedRef.current) setModalError(extractValidationError(err));
    } finally {
      if (mountedRef.current) setIsLoadingEvaluations(false);
    }
  }, []);

  useEffect(() => {
    const targetId = initialEvaluateSessionId?.trim();
    if (!targetId || isLoadingHistory || autoOpenedSessionRef.current === targetId) return;
    const match = historyItems.find(
      (item) => item.sessionId === targetId && item.state === "COMPLETED",
    );
    if (match) {
      autoOpenedSessionRef.current = targetId;
      window.history.replaceState(null, "", "#/history");
      void openEvaluationModal(match);
    }
  }, [historyItems, initialEvaluateSessionId, isLoadingHistory, openEvaluationModal]);

  const closeEvaluationModal = useCallback(() => {
    if (isSubmittingEvaluation) return;
    setActiveEvaluationItem(null);
    setExistingEvaluations([]);
    setModalError(null);
  }, [isSubmittingEvaluation]);

  const submitHumanEvaluation = useCallback(
    async (payload: CreateHumanEvaluationPayload): Promise<boolean> => {
      if (!activeEvaluationItem) return false;
      setIsSubmittingEvaluation(true);
      setModalError(null);
      try {
        const created = await tutoiaApi.recordHumanEvaluation(
          activeEvaluationItem.sessionId,
          payload,
        );
        if (!mountedRef.current) return true;
        setExistingEvaluations((prev) => [...prev, created]);
        await Promise.all([fetchHistory(), fetchConcordance()]);
        if (mountedRef.current) setActiveEvaluationItem(null);
        return true;
      } catch (err) {
        if (mountedRef.current) setModalError(extractValidationError(err));
        return false;
      } finally {
        if (mountedRef.current) setIsSubmittingEvaluation(false);
      }
    },
    [activeEvaluationItem, fetchConcordance, fetchHistory],
  );

  const downloadActa = useCallback(async (sessionId: string, format: ActaExportFormat) => {
    const key = `${sessionId}-${format}`;
    setDownloadingActaKey(key);
    setErrorMessage(null);
    try {
      const file = await tutoiaApi.downloadActaReport(sessionId, format);
      triggerBrowserFileDownload(file.blob, file.filename);
    } catch (err) {
      if (mountedRef.current) setErrorMessage(extractValidationError(err));
    } finally {
      if (mountedRef.current) setDownloadingActaKey(null);
    }
  }, []);

  const exportConcordanceCsv = useCallback(async () => {
    setIsExportingCsv(true);
    setErrorMessage(null);
    try {
      await tutoiaApi.downloadConcordanceCsv(resolvedFdcType);
    } catch (err) {
      if (mountedRef.current) setErrorMessage(extractValidationError(err));
    } finally {
      if (mountedRef.current) setIsExportingCsv(false);
    }
  }, [resolvedFdcType]);

  const resetFilters = useCallback(() => {
    setSearchQuery("");
    setDebouncedQuery("");
    setFdcFilter("ALL");
    setStateFilter("ALL");
  }, []);

  return {
    historyItems,
    historyTotal,
    concordance,
    searchQuery,
    setSearchQuery,
    fdcFilter,
    setFdcFilter,
    stateFilter,
    setStateFilter,
    isLoadingHistory,
    isLoadingConcordance,
    errorMessage,
    downloadingActaKey,
    isExportingCsv,
    activeEvaluationItem,
    existingEvaluations,
    isLoadingEvaluations,
    isSubmittingEvaluation,
    modalError,
    openEvaluationModal,
    closeEvaluationModal,
    submitHumanEvaluation,
    downloadActa,
    exportConcordanceCsv,
    refreshAll: () => Promise.all([fetchHistory(), fetchConcordance()]),
    resetFilters,
  };
}
