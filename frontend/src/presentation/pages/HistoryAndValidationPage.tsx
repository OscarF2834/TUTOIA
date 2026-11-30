import { useState } from "react";
import { AlertCircle, BarChart3, ClipboardList, GraduationCap } from "lucide-react";
import type { HistoryFdcFilter } from "@/domain/models/validation";
import { HISTORY_FDC_FILTER_OPTIONS } from "@/domain/rules/validationRules";
import { ConcordanceMetricsPanel } from "@/presentation/components/features/validation/ConcordanceMetricsPanel";
import { DefenseHistoryTable } from "@/presentation/components/features/validation/DefenseHistoryTable";
import { HistoryFiltersBar } from "@/presentation/components/features/validation/HistoryFiltersBar";
import { HumanEvaluationModal } from "@/presentation/components/features/validation/HumanEvaluationModal";
import { Badge, Button, Select } from "@/presentation/components/ui";
import { useValidationDashboard } from "@/presentation/hooks/useValidationDashboard";

export interface HistoryAndValidationPageProps {
  initialEvaluateSessionId?: string | null;
  initialTab?: "history" | "concordance";
  onOpenDefenseSession: (sessionId: string) => void;
}

export default function HistoryAndValidationPage({
  initialEvaluateSessionId,
  initialTab = "history",
  onOpenDefenseSession,
}: HistoryAndValidationPageProps) {
  const [activeTab, setActiveTab] = useState<"history" | "concordance">(initialTab);
  const {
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
    refreshAll,
    resetFilters,
  } = useValidationDashboard(initialEvaluateSessionId);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm">
              <GraduationCap className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight text-slate-900">
                  Historial, Revisión Docente y Concordancia
                </h1>
                <Badge variant="brand" size="sm">
                  UTS · Módulo 3B
                </Badge>
              </div>
              <p className="text-sm text-slate-600">
                Consulta actas de sustentación, registra evaluaciones paralelas del jurado y analiza
                la concordancia estadística frente a AURA.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={activeTab === "history" ? "primary" : "outline"}
              onClick={() => setActiveTab("history")}
              leftIcon={<ClipboardList className="h-4 w-4" />}
            >
              Historial de Sustentaciones
            </Button>
            <Button
              type="button"
              size="sm"
              variant={activeTab === "concordance" ? "primary" : "outline"}
              onClick={() => setActiveTab("concordance")}
              leftIcon={<BarChart3 className="h-4 w-4" />}
            >
              Concordancia AURA vs. Jurados
            </Button>
          </div>
        </header>

        {errorMessage && (
          <div
            role="alert"
            className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        <main className="space-y-5">
          {activeTab === "history" ? (
            <>
              <HistoryFiltersBar
                searchQuery={searchQuery}
                fdcFilter={fdcFilter}
                stateFilter={stateFilter}
                isLoading={isLoadingHistory}
                onSearchChange={setSearchQuery}
                onFdcFilterChange={setFdcFilter}
                onStateFilterChange={setStateFilter}
                onResetFilters={resetFilters}
                onRefresh={() => void refreshAll()}
              />

              <DefenseHistoryTable
                items={historyItems}
                total={historyTotal}
                isLoading={isLoadingHistory}
                downloadingActaKey={downloadingActaKey}
                onOpenInSala={onOpenDefenseSession}
                onDownloadActa={(sid, fmt) => void downloadActa(sid, fmt)}
                onOpenEvaluateModal={(item) => void openEvaluationModal(item)}
              />
            </>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="w-full sm:w-72">
                  <Select
                    label="Filtrar métricas por formato"
                    value={fdcFilter}
                    options={HISTORY_FDC_FILTER_OPTIONS}
                    onChange={(e) => setFdcFilter(e.target.value as HistoryFdcFilter)}
                  />
                </div>
              </div>

              <ConcordanceMetricsPanel
                report={concordance}
                isLoading={isLoadingConcordance}
                isExportingCsv={isExportingCsv}
                onExportCsv={() => void exportConcordanceCsv()}
                onGoToHistory={() => setActiveTab("history")}
              />
            </div>
          )}
        </main>
      </div>

      <HumanEvaluationModal
        isOpen={Boolean(activeEvaluationItem)}
        sessionItem={activeEvaluationItem}
        existingEvaluations={existingEvaluations}
        isLoadingEvaluations={isLoadingEvaluations}
        isSubmitting={isSubmittingEvaluation}
        serverError={modalError}
        onClose={closeEvaluationModal}
        onSubmit={submitHumanEvaluation}
      />
    </div>
  );
}
