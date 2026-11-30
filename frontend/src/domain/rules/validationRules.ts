import type {
  EvaluatorRole,
  HumanVerdict,
  RubricCriteriaScores,
  RubricCriterionCode,
} from "@/domain/models/validation";

export interface ValidationSelectOption<T extends string> {
  value: T;
  label: string;
}

export interface ValidationCriterionConfig {
  code: RubricCriterionCode;
  label: string;
  weight: number;
  weightPercent: number;
}

export const UTS_VALIDATION_CRITERIA: ReadonlyArray<ValidationCriterionConfig> = [
  { code: "pertinencia", label: "Pertinencia de la respuesta", weight: 0.3, weightPercent: 30 },
  { code: "coherencia", label: "Coherencia y fluidez argumentativa", weight: 0.25, weightPercent: 25 },
  { code: "fundamentacion", label: "Fundamentación teórica", weight: 0.25, weightPercent: 25 },
  { code: "metodologia", label: "Dominio metodológico", weight: 0.2, weightPercent: 20 },
];

export const DEFAULT_HUMAN_CRITERIA_SCORES: RubricCriteriaScores = {
  pertinencia: 4.0,
  coherencia: 4.0,
  fundamentacion: 4.0,
  metodologia: 4.0,
};

export const EVALUATOR_ROLE_OPTIONS: ReadonlyArray<ValidationSelectOption<EvaluatorRole>> = [
  { value: "JURADO_1", label: "Jurado Evaluador 1" },
  { value: "JURADO_2", label: "Jurado Evaluador 2" },
  { value: "DIRECTOR", label: "Director de Proyecto" },
];

export const EVALUATOR_ROLE_LABELS: Record<EvaluatorRole, string> = {
  JURADO_1: "Jurado Evaluador 1",
  JURADO_2: "Jurado Evaluador 2",
  DIRECTOR: "Director",
};

export const HUMAN_VERDICT_OPTIONS: ReadonlyArray<ValidationSelectOption<HumanVerdict>> = [
  { value: "APROBADO", label: "APROBADO" },
  { value: "APROBADO_CON_OBSERVACIONES", label: "APROBADO CON OBSERVACIONES" },
  { value: "NO_APROBADO", label: "NO APROBADO" },
];

export const VERDICT_BADGE_META: Record<
  string,
  { label: string; badgeVariant: "success" | "warning" | "danger" | "neutral" }
> = {
  APROBADO: { label: "APROBADO", badgeVariant: "success" },
  APROBADO_CON_OBSERVACIONES: { label: "APROBADO CON OBS.", badgeVariant: "warning" },
  APLAZADO: { label: "APLAZADO", badgeVariant: "warning" },
  NO_APROBADO: { label: "NO APROBADO", badgeVariant: "danger" },
};

export const HISTORY_FDC_FILTER_OPTIONS = [
  { value: "ALL", label: "Todos los formatos" },
  { value: "FDC_124", label: "F-DC-124 (Propuesta)" },
  { value: "FDC_125", label: "F-DC-125 (Informe Final)" },
] as const;

export const HISTORY_STATE_FILTER_OPTIONS = [
  { value: "ALL", label: "Todos los estados" },
  { value: "COMPLETED", label: "Finalizadas" },
  { value: "IN_PROGRESS", label: "En curso" },
] as const;

export function computeHumanWeightedScore(scores: RubricCriteriaScores): number {
  let total = 0;
  for (const criterion of UTS_VALIDATION_CRITERIA) {
    const raw = Number(scores[criterion.code]);
    const clamped = Number.isFinite(raw) ? Math.max(0, Math.min(5, raw)) : 0;
    total += clamped * criterion.weight;
  }
  return Math.round(total * 100) / 100;
}

export function validateHumanEvaluationInput(
  evaluatorName: string,
  scores: RubricCriteriaScores,
): string | null {
  if (evaluatorName.trim().length < 2) {
    return "Ingrese el nombre completo del docente evaluador (mínimo 2 caracteres).";
  }
  for (const criterion of UTS_VALIDATION_CRITERIA) {
    const score = Number(scores[criterion.code]);
    if (!Number.isFinite(score) || score < 0 || score > 5) {
      return `El puntaje de "${criterion.label}" debe estar entre 0.0 y 5.0.`;
    }
  }
  return null;
}

export function resolveVerdictBadge(verdict: string | null): {
  label: string;
  badgeVariant: "success" | "warning" | "danger" | "neutral";
} {
  if (!verdict) return { label: "SIN VEREDICTO", badgeVariant: "neutral" };
  return (
    VERDICT_BADGE_META[verdict.trim().toUpperCase()] ?? {
      label: verdict,
      badgeVariant: "neutral",
    }
  );
}

export function formatAcademicDate(isoString: string | null): string {
  if (!isoString) return "En progreso";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return isoString;
  return new Intl.DateTimeFormat("es-CO", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

export function mapValidationApiError(status: number, detail: string, code: string): string {
  if (status === 404 || code === "DEFENSE_SESSION_NOT_FOUND") {
    return "La sesión de sustentación solicitada no fue encontrada.";
  }
  if (status === 409 || code === "DEFENSE_SESSION_NOT_COMPLETED") {
    return "Solo se puede registrar calificación docente cuando la sustentación está finalizada.";
  }
  if (status === 422 || code === "VALIDATION_INVALID_HUMAN_EVALUATION") {
    return detail || "Verifique el nombre del evaluador y los puntajes de la rúbrica (0.0 a 5.0).";
  }
  return detail || "Ocurrió un error al consultar el módulo de historial y validación.";
}
