import type { DefenseState, JuryProfile } from "@/domain/models/defense";
import type { FdcType } from "@/domain/models/fdc";
import type {
  ConcordanceReport,
  CreateHumanEvaluationPayload,
  CriterionConcordance,
  DefenseHistoryItem,
  DefenseHistoryPage,
  EvaluatorRole,
  HumanJuryEvaluation,
  HumanVerdict,
  SessionConcordancePair,
} from "@/domain/models/validation";

export interface DefenseHistoryItemDto {
  session_id: string;
  fdc_document_id: string;
  project_id: string;
  project_title: string;
  authors: string[];
  academic_program: string;
  fdc_type: FdcType;
  jury_profile: JuryProfile;
  state: DefenseState;
  aura_score: number | null;
  aura_verdict: string | null;
  has_human_evaluation: boolean;
  human_evaluations_count: number;
  human_average_score: number | null;
  created_at: string;
  completed_at: string | null;
}

export interface DefenseHistoryResponseDto {
  items: DefenseHistoryItemDto[];
  total: number;
  limit: number;
  offset: number;
}

export interface HumanEvaluationResponseDto {
  id: string;
  session_id: string;
  evaluator_name: string;
  evaluator_role: EvaluatorRole;
  criteria_scores: Record<string, number>;
  weighted_score: number;
  human_verdict: HumanVerdict;
  observations: string;
  created_at: string;
}

export interface RecordHumanEvaluationRequestDto {
  evaluator_name: string;
  evaluator_role: EvaluatorRole;
  criteria_scores: Record<string, number>;
  human_verdict: HumanVerdict;
  observations: string;
}

export interface CriterionConcordanceDto {
  code: string;
  label: string;
  weight: number;
  mean_aura_score: number;
  mean_human_score: number;
  mae: number;
  mean_bias: number;
}

export interface SessionConcordancePairDto {
  session_id: string;
  fdc_document_id: string;
  project_title: string;
  fdc_type: FdcType;
  evaluated_at: string;
  human_evaluations_count: number;
  aura_score: number;
  human_score: number;
  score_diff: number;
  aura_verdict: string;
  human_verdict: string;
  verdict_agreement: boolean;
  aura_criteria: Record<string, number>;
  human_criteria: Record<string, number>;
}

export interface ConcordanceReportResponseDto {
  paired_sessions_count: number;
  mean_aura_score: number | null;
  mean_human_score: number | null;
  mae: number | null;
  rmse: number | null;
  mean_bias: number | null;
  pearson_r: number | null;
  verdict_agreement_rate: number | null;
  criteria_comparison: CriterionConcordanceDto[];
  session_pairs: SessionConcordancePairDto[];
}

export function mapDefenseHistoryItemDtoToDomain(dto: DefenseHistoryItemDto): DefenseHistoryItem {
  return {
    sessionId: dto.session_id,
    fdcDocumentId: dto.fdc_document_id,
    projectId: dto.project_id,
    projectTitle: dto.project_title,
    authors: dto.authors,
    academicProgram: dto.academic_program,
    fdcType: dto.fdc_type,
    juryProfile: dto.jury_profile,
    state: dto.state,
    auraScore: dto.aura_score,
    auraVerdict: dto.aura_verdict,
    hasHumanEvaluation: dto.has_human_evaluation,
    humanEvaluationsCount: dto.human_evaluations_count,
    humanAverageScore: dto.human_average_score,
    createdAt: dto.created_at,
    completedAt: dto.completed_at,
  };
}

export function mapDefenseHistoryPageDtoToDomain(dto: DefenseHistoryResponseDto): DefenseHistoryPage {
  return {
    items: dto.items.map(mapDefenseHistoryItemDtoToDomain),
    total: dto.total,
    limit: dto.limit,
    offset: dto.offset,
  };
}

export function mapHumanEvaluationDtoToDomain(dto: HumanEvaluationResponseDto): HumanJuryEvaluation {
  return {
    id: dto.id,
    sessionId: dto.session_id,
    evaluatorName: dto.evaluator_name,
    evaluatorRole: dto.evaluator_role,
    criteriaScores: dto.criteria_scores,
    weightedScore: dto.weighted_score,
    humanVerdict: dto.human_verdict,
    observations: dto.observations,
    createdAt: dto.created_at,
  };
}

export function mapCreateHumanEvaluationToDto(
  payload: CreateHumanEvaluationPayload,
): RecordHumanEvaluationRequestDto {
  return {
    evaluator_name: payload.evaluatorName.trim(),
    evaluator_role: payload.evaluatorRole,
    criteria_scores: { ...payload.criteriaScores },
    human_verdict: payload.humanVerdict,
    observations: payload.observations.trim(),
  };
}

function mapCriterionConcordanceDtoToDomain(dto: CriterionConcordanceDto): CriterionConcordance {
  return {
    code: dto.code,
    label: dto.label,
    weight: dto.weight,
    meanAuraScore: dto.mean_aura_score,
    meanHumanScore: dto.mean_human_score,
    mae: dto.mae,
    meanBias: dto.mean_bias,
  };
}

function mapSessionPairDtoToDomain(dto: SessionConcordancePairDto): SessionConcordancePair {
  return {
    sessionId: dto.session_id,
    fdcDocumentId: dto.fdc_document_id,
    projectTitle: dto.project_title,
    fdcType: dto.fdc_type,
    evaluatedAt: dto.evaluated_at,
    humanEvaluationsCount: dto.human_evaluations_count,
    auraScore: dto.aura_score,
    humanScore: dto.human_score,
    scoreDiff: dto.score_diff,
    auraVerdict: dto.aura_verdict,
    humanVerdict: dto.human_verdict,
    verdictAgreement: dto.verdict_agreement,
    auraCriteria: dto.aura_criteria,
    humanCriteria: dto.human_criteria,
  };
}

export function mapConcordanceReportDtoToDomain(dto: ConcordanceReportResponseDto): ConcordanceReport {
  return {
    pairedSessionsCount: dto.paired_sessions_count,
    meanAuraScore: dto.mean_aura_score,
    meanHumanScore: dto.mean_human_score,
    mae: dto.mae,
    rmse: dto.rmse,
    meanBias: dto.mean_bias,
    pearsonR: dto.pearson_r,
    verdictAgreementRate: dto.verdict_agreement_rate,
    criteriaComparison: dto.criteria_comparison.map(mapCriterionConcordanceDtoToDomain),
    sessionPairs: dto.session_pairs.map(mapSessionPairDtoToDomain),
  };
}
