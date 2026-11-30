import { RotateCcw, Search } from "lucide-react";
import type { HistoryFdcFilter, HistoryStateFilter } from "@/domain/models/validation";
import {
  HISTORY_FDC_FILTER_OPTIONS,
  HISTORY_STATE_FILTER_OPTIONS,
} from "@/domain/rules/validationRules";
import { Button, Card, Input, Select } from "@/presentation/components/ui";

export interface HistoryFiltersBarProps {
  searchQuery: string;
  fdcFilter: HistoryFdcFilter;
  stateFilter: HistoryStateFilter;
  isLoading: boolean;
  onSearchChange: (value: string) => void;
  onFdcFilterChange: (value: HistoryFdcFilter) => void;
  onStateFilterChange: (value: HistoryStateFilter) => void;
  onResetFilters: () => void;
  onRefresh: () => void;
}

export function HistoryFiltersBar({
  searchQuery,
  fdcFilter,
  stateFilter,
  isLoading,
  onSearchChange,
  onFdcFilterChange,
  onStateFilterChange,
  onResetFilters,
  onRefresh,
}: HistoryFiltersBarProps) {
  const hasFilters = Boolean(searchQuery.trim()) || fdcFilter !== "ALL" || stateFilter !== "ALL";

  return (
    <Card padding="sm">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
        <div className="md:col-span-5">
          <Input
            label="Buscar por título del proyecto o estudiante"
            placeholder="Ej. Plataforma inteligente o Ana María…"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            leftAddon={<Search className="h-4 w-4" />}
          />
        </div>

        <div className="md:col-span-3">
          <Select
            label="Formato FDC"
            value={fdcFilter}
            options={HISTORY_FDC_FILTER_OPTIONS}
            onChange={(e) => onFdcFilterChange(e.target.value as HistoryFdcFilter)}
          />
        </div>

        <div className="md:col-span-2">
          <Select
            label="Estado"
            value={stateFilter}
            options={HISTORY_STATE_FILTER_OPTIONS}
            onChange={(e) => onStateFilterChange(e.target.value as HistoryStateFilter)}
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 md:col-span-2">
          {hasFilters && (
            <Button type="button" variant="ghost" size="md" onClick={onResetFilters}>
              Limpiar
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="md"
            isLoading={isLoading}
            onClick={onRefresh}
            leftIcon={<RotateCcw className="h-4 w-4" />}
          >
            Actualizar
          </Button>
        </div>
      </div>
    </Card>
  );
}
