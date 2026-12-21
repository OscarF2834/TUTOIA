import type { FdcType } from "@/domain/models/fdc";
import type {
  ConcordanceReport,
  CreateHumanEvaluationPayload,
  DefenseHistoryFilterParams,
  DefenseHistoryPage,
  HumanJuryEvaluation,
} from "@/domain/models/validation";
import { httpRequest, requestBlobWithMeta } from "@/infrastructure/api/httpClient";
import {
  mapConcordanceReportDtoToDomain,
  mapCreateHumanEvaluationToDto,
  mapDefenseHistoryPageDtoToDomain,
  mapHumanEvaluationDtoToDomain,
  type ConcordanceReportResponseDto,
  type DefenseHistoryResponseDto,
  type HumanEvaluationResponseDto,
} from "@/infrastructure/api/mappers/validationMapper";
import { triggerBrowserFileDownload } from "@/infrastructure/files/browserDownloadAdapter";

export async function requestDefenseHistory(
  params: DefenseHistoryFilterParams = {},
  signal?: AbortSignal,
): Promise<DefenseHistoryPage> {
  const qs = new URLSearchParams();
  if (params.fdcType) qs.set("fdc_type", params.fdcType);
  if (params.state) qs.set("state", params.state);
  const cleanQ = params.q?.trim();
  if (cleanQ) qs.set("q", cleanQ);
  if (params.limit !== undefined) qs.set("limit", String(params.limit));
  if (params.offset !== undefined) qs.set("offset", String(params.offset));
  const querySuffix = qs.toString() ? `?${qs.toString()}` : "";
  const dto = await httpRequest<DefenseHistoryResponseDto>(
    `/api/v1/validation/history${querySuffix}`,
    { signal },
  );
  return mapDefenseHistoryPageDtoToDomain(dto);
}

export async function requestHumanEvaluations(
  sessionId: string,
  signal?: AbortSignal,
): Promise<HumanJuryEvaluation[]> {
  const dtos = await httpRequest<HumanEvaluationResponseDto[]>(
    `/api/v1/validation/sessions/${encodeURIComponent(sessionId)}/human-evaluations`,
    { signal },
  );
  return dtos.map(mapHumanEvaluationDtoToDomain);
}

export async function submitHumanEvaluation(
  sessionId: string,
  payload: CreateHumanEvaluationPayload,
  signal?: AbortSignal,
): Promise<HumanJuryEvaluation> {
  const dto = await httpRequest<HumanEvaluationResponseDto>(
    `/api/v1/validation/sessions/${encodeURIComponent(sessionId)}/human-evaluations`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mapCreateHumanEvaluationToDto(payload)),
      signal,
    },
  );
  return mapHumanEvaluationDtoToDomain(dto);
}

export async function requestConcordanceReport(
  fdcType?: FdcType,
  signal?: AbortSignal,
): Promise<ConcordanceReport> {
  const querySuffix = fdcType ? `?fdc_type=${encodeURIComponent(fdcType)}` : "";
  const dto = await httpRequest<ConcordanceReportResponseDto>(
    `/api/v1/validation/concordance${querySuffix}`,
    { signal },
  );
  return mapConcordanceReportDtoToDomain(dto);
}

export async function requestConcordanceCsvDownload(
  fdcType?: FdcType,
  signal?: AbortSignal,
): Promise<string> {
  const querySuffix = fdcType ? `?fdc_type=${encodeURIComponent(fdcType)}` : "";
  const { blob, contentDisposition } = await requestBlobWithMeta(
    `/api/v1/validation/concordance/export.csv${querySuffix}`,
    { method: "GET", signal },
  );
  const match = contentDisposition?.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1]?.trim() || "tutoia_concordancia.csv";
  triggerBrowserFileDownload(blob, filename);
  return filename;
}
