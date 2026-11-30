import type { DefenseState, JuryProfile } from "@/domain/models/defense";
import type { FdcType } from "@/domain/models/fdc";

export type EvaluatorRole = "JURADO_1" | "JURADO_2" | "DIRECTOR";

export type HumanVerdict =
  | "APROBADO"
  | "APROBADO_CON_OBSERVACIONES"
  | "NO_APROBADO";

export type RubricCriterionCode =
  | "pertinencia"
  | "coherencia"
  | "fundamentacion"
  | "metodologia";

export type RubricCriteriaScores = Record<RubricCriterionCode, number>;

export type HistoryFdcFilter = "ALL" | FdcType;
export type HistoryStateFilter = "ALL" | "COMPLETED" | "IN_PROGRESS";

export interface DefenseHistoryFilterParams {
  fdcType?: FdcType;
  state?: DefenseState;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface DefenseHistoryItem {
  sessionId: string;
  fdcDocumentId: string;
  projectId: string;
  projectTitle: string;
  authors: string[];
  academicProgram: string;
  fdcType: FdcType;
  juryProfile: JuryProfile;
  state: DefenseState;
  auraScore: number | null;
  auraVerdict: string | null;
  hasHumanEvaluation: boolean;
  humanEvaluationsCount: number;
  humanAverageScore: number | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DefenseHistoryPage {
  items: DefenseHistoryItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface HumanJuryEvaluation {
  id: string;
  sessionId: string;
  evaluatorName: string;
  evaluatorRole: EvaluatorRole;
  criteriaScores: Record<string, number>;
  weightedScore: number;
  humanVerdict: HumanVerdict;
  observations: string;
  createdAt: string;
}

export interface CreateHumanEvaluationPayload {
  evaluatorName: string;
  evaluatorRole: EvaluatorRole;
  criteriaScores: RubricCriteriaScores;
  humanVerdict: HumanVerdict;
  observations: string;
}

export interface CriterionConcordance {
  code: string;
  label: string;
  weight: number;
  meanAuraScore: number;
  meanHumanScore: number;
  mae: number;
  meanBias: number;
}

export interface SessionConcordancePair {
  sessionId: string;
  fdcDocumentId: string;
  projectTitle: string;
  fdcType: FdcType;
  evaluatedAt: string;
  humanEvaluationsCount: number;
  auraScore: number;
  humanScore: number;
  scoreDiff: number;
  auraVerdict: string;
  humanVerdict: string;
  verdictAgreement: boolean;
  auraCriteria: Record<string, number>;
  humanCriteria: Record<string, number>;
}

export interface ConcordanceReport {
  pairedSessionsCount: number;
  meanAuraScore: number | null;
  meanHumanScore: number | null;
  mae: number | null;
  rmse: number | null;
  meanBias: number | null;
  pearsonR: number | null;
  verdictAgreementRate: number | null;
  criteriaComparison: CriterionConcordance[];
  sessionPairs: SessionConcordancePair[];
}
