import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ClipboardCheck } from "lucide-react";
import type {
  CreateHumanEvaluationPayload,
  DefenseHistoryItem,
  EvaluatorRole,
  HumanJuryEvaluation,
  HumanVerdict,
  RubricCriteriaScores,
  RubricCriterionCode,
} from "@/domain/models/validation";
import {
  computeHumanWeightedScore,
  EVALUATOR_ROLE_LABELS,
  EVALUATOR_ROLE_OPTIONS,
  formatAcademicDate,
  HUMAN_VERDICT_OPTIONS,
  resolveVerdictBadge,
  UTS_VALIDATION_CRITERIA,
  validateHumanEvaluationInput,
} from "@/domain/rules/validationRules";
import { Badge, Button, Input, Modal, Select, Textarea } from "@/presentation/components/ui";

export interface HumanEvaluationModalProps {
  isOpen: boolean;
  sessionItem: DefenseHistoryItem | null;
  existingEvaluations: HumanJuryEvaluation[];
  isLoadingEvaluations: boolean;
  isSubmitting: boolean;
  serverError: string | null;
  onClose: () => void;
  onSubmit: (payload: CreateHumanEvaluationPayload) => Promise<boolean>;
}

const INITIAL_SCORE_TEXTS: Record<RubricCriterionCode, string> = {
  pertinencia: "4.0",
  coherencia: "4.0",
  fundamentacion: "4.0",
  metodologia: "4.0",
};

function toNumericScores(raw: Record<RubricCriterionCode, string>): RubricCriteriaScores {
  const parse = (val: string): number => (val.trim() === "" ? Number.NaN : Number(val));
  return {
    pertinencia: parse(raw.pertinencia),
    coherencia: parse(raw.coherencia),
    fundamentacion: parse(raw.fundamentacion),
    metodologia: parse(raw.metodologia),
  };
}

export function HumanEvaluationModal({
  isOpen,
  sessionItem,
  existingEvaluations,
  isLoadingEvaluations,
  isSubmitting,
  serverError,
  onClose,
  onSubmit,
}: HumanEvaluationModalProps) {
  const [evaluatorName, setEvaluatorName] = useState("");
  const [evaluatorRole, setEvaluatorRole] = useState<EvaluatorRole>("JURADO_1");
  const [scoreTexts, setScoreTexts] = useState<Record<RubricCriterionCode, string>>(INITIAL_SCORE_TEXTS);
  const [humanVerdict, setHumanVerdict] = useState<HumanVerdict>("APROBADO");
  const [observations, setObservations] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && sessionItem) {
      setEvaluatorName("");
      setEvaluatorRole("JURADO_1");
      setScoreTexts(INITIAL_SCORE_TEXTS);
      setHumanVerdict("APROBADO");
      setObservations("");
      setValidationError(null);
    }
  }, [isOpen, sessionItem?.sessionId]);

  if (!sessionItem) return null;

  const numericScores = toNumericScores(scoreTexts);
  const liveWeightedScore = computeHumanWeightedScore(numericScores);
  const auraVerdictBadge = resolveVerdictBadge(sessionItem.auraVerdict);
  const auraDiff =
    sessionItem.auraScore !== null ? sessionItem.auraScore - liveWeightedScore : null;
  const displayError = validationError || serverError;

  const handleConfirm = async () => {
    const err = validateHumanEvaluationInput(evaluatorName, numericScores);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    await onSubmit({
      evaluatorName: evaluatorName.trim(),
      evaluatorRole,
      criteriaScores: numericScores,
      humanVerdict,
      observations: observations.trim(),
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title="Registro de calificación docente (Human-in-the-Loop)"
      description={sessionItem.projectTitle}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="primary"
            isLoading={isSubmitting}
            onClick={() => void handleConfirm()}
            leftIcon={<ClipboardCheck className="h-4 w-4" />}
          >
            Guardar evaluación docente
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="space-y-1 text-xs text-slate-600">
            <p className="font-semibold text-slate-900">Referencia preliminar de AURA</p>
            <p>
              {sessionItem.authors.length > 0
                ? sessionItem.authors.join(" · ")
                : "Sustentante registrado"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="brand">
              <span className="tabular-nums">
                AURA: {sessionItem.auraScore !== null ? `${sessionItem.auraScore.toFixed(2)} / 5.0` : "N/A"}
              </span>
            </Badge>
            <Badge variant={auraVerdictBadge.badgeVariant}>{auraVerdictBadge.label}</Badge>
          </div>
        </div>

        {(isLoadingEvaluations || existingEvaluations.length > 0) && (
          <section className="space-y-2 rounded-xl border border-sky-200 bg-sky-50/50 p-3.5">
            <p className="text-xs font-semibold text-sky-950">
              Evaluaciones docentes previas ({existingEvaluations.length})
            </p>
            {isLoadingEvaluations ? (
              <p className="text-xs text-slate-600">Consultando evaluaciones registradas…</p>
            ) : (
              <ul className="space-y-2">
                {existingEvaluations.map((ev) => {
                  const badge = resolveVerdictBadge(ev.humanVerdict);
                  return (
                    <li
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200/80 bg-white px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900">{ev.evaluatorName}</span>{" "}
                        <span className="text-slate-500">
                          ({EVALUATOR_ROLE_LABELS[ev.evaluatorRole]}) ·{" "}
                          {formatAcademicDate(ev.createdAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sky-900 tabular-nums">
                          {ev.weightedScore.toFixed(2)} / 5.0
                        </span>
                        <Badge variant={badge.badgeVariant} size="sm">
                          {badge.label}
                        </Badge>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {displayError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
            <span>{displayError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Nombre del docente evaluador"
            placeholder="Ej. Mg. Jaidiver Lombo Guzmán"
            value={evaluatorName}
            onChange={(e) => setEvaluatorName(e.target.value)}
            required
          />
          <Select
            label="Rol en el tribunal"
            value={evaluatorRole}
            options={EVALUATOR_ROLE_OPTIONS}
            onChange={(e) => setEvaluatorRole(e.target.value as EvaluatorRole)}
          />
        </div>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Calificación por criterios de la rúbrica UTS (0.0 – 5.0)
            </h3>
            <div className="inline-flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
              <span className="font-medium text-sky-950">Nota ponderada docente:</span>
              <span className="font-bold text-sky-900 tabular-nums">
                {liveWeightedScore.toFixed(2)} / 5.0
              </span>
              {auraDiff !== null && (
                <span className="text-slate-600 tabular-nums">
                  (Δ AURA: {auraDiff >= 0 ? `+${auraDiff.toFixed(2)}` : auraDiff.toFixed(2)})
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {UTS_VALIDATION_CRITERIA.map((criterion) => (
              <Input
                key={criterion.code}
                type="number"
                min="0"
                max="5"
                step="0.1"
                label={`${criterion.label} (${criterion.weightPercent}%)`}
                value={scoreTexts[criterion.code]}
                onChange={(e) =>
                  setScoreTexts((prev) => ({ ...prev, [criterion.code]: e.target.value }))
                }
              />
            ))}
          </div>
        </section>

        <div className="grid grid-cols-1 gap-4">
          <Select
            label="Veredicto definitivo del evaluador"
            value={humanVerdict}
            options={HUMAN_VERDICT_OPTIONS}
            onChange={(e) => setHumanVerdict(e.target.value as HumanVerdict)}
          />
          <Textarea
            label="Observaciones académicas del jurado (opcional)"
            rows={3}
            placeholder="Registre fortalezas metodológicas, correcciones solicitadas o comentarios del acta…"
            value={observations}
            onChange={(e) => setObservations(e.target.value)}
          />
        </div>
      </div>
    </Modal>
  );
}
