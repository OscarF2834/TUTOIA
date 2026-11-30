import type { FdcType } from "@/domain/models/fdc";
import type {
  ConcordanceReport,
  CreateHumanEvaluationPayload,
  DefenseHistoryFilterParams,
  DefenseHistoryPage,
  HumanJuryEvaluation,
} from "@/domain/models/validation";

export interface IValidationApi {
  listHistory(params?: DefenseHistoryFilterParams, signal?: AbortSignal): Promise<DefenseHistoryPage>;
  listHumanEvaluations(sessionId: string, signal?: AbortSignal): Promise<HumanJuryEvaluation[]>;
  recordHumanEvaluation(
    sessionId: string,
    payload: CreateHumanEvaluationPayload,
    signal?: AbortSignal,
  ): Promise<HumanJuryEvaluation>;
  getConcordanceReport(fdcType?: FdcType, signal?: AbortSignal): Promise<ConcordanceReport>;
  downloadConcordanceCsv(fdcType?: FdcType, signal?: AbortSignal): Promise<string>;
}
