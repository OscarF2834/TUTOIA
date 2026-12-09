import type {
  ActaExportFormat,
  CreateDefenseSessionRequest,
  DefenseSession,
  DownloadedActaFile,
  SynthesizedSpeechPayload,
  TurnSubmissionResult,
} from "@/domain/models/defense";
import type { FdcDocumentResult, FdcUploadRequest } from "@/domain/models/fdc";
import type { FdcType } from "@/domain/models/fdc";
import type {
  ConcordanceReport,
  CreateHumanEvaluationPayload,
  DefenseHistoryFilterParams,
  DefenseHistoryPage,
  HumanJuryEvaluation,
} from "@/domain/models/validation";
import type { IDefenseApi } from "@/domain/ports/defenseApiPort";
import type { IFdcApiPort } from "@/domain/ports/fdcApiPort";
import type { IValidationApi } from "@/domain/ports/validationApiPort";
import {
  httpRequest,
  requestBlobWithHeaders,
  requestBlobWithMeta,
} from "@/infrastructure/api/httpClient";
import {
  mapDefenseSessionDtoToDomain,
  mapTurnSubmissionDtoToDomain,
  type DefenseSessionResponseDto,
  type TurnSubmissionResponseDto,
} from "@/infrastructure/api/mappers/defenseMapper";
import {
  mapFdcResponseDtoToDomain,
  type FdcDocumentResponseDto,
} from "@/infrastructure/api/mappers/fdcMapper";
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

export class TutoiaApiFacade implements IFdcApiPort, IDefenseApi, IValidationApi {
  async uploadFdc(request: FdcUploadRequest, signal?: AbortSignal): Promise<FdcDocumentResult> {
    const formData = new FormData();
    formData.append("file", request.file);
    formData.append("fdc_type", request.fdcType);

    const trimmedProgram = request.academicProgram?.trim();
    if (trimmedProgram) {
      formData.append("academic_program", trimmedProgram);
    }
    if (request.modality) {
      formData.append("modality", request.modality);
    }

    const dto = await httpRequest<FdcDocumentResponseDto>("/api/v1/fdc/upload", {
      method: "POST",
      body: formData,
      signal,
    });
    return mapFdcResponseDtoToDomain(dto);
  }

  async getFdcById(documentId: string, signal?: AbortSignal): Promise<FdcDocumentResult> {
    const dto = await httpRequest<FdcDocumentResponseDto>(
      `/api/v1/fdc/${encodeURIComponent(documentId)}`,
      { signal },
    );
    return mapFdcResponseDtoToDomain(dto);
  }

  async createSession(
    request: CreateDefenseSessionRequest,
    signal?: AbortSignal,
  ): Promise<DefenseSession> {
    const dto = await httpRequest<DefenseSessionResponseDto>("/api/v1/defense/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fdc_document_id: request.fdcDocumentId,
        jury_profile: request.juryProfile,
      }),
      signal,
    });
    return mapDefenseSessionDtoToDomain(dto);
  }

  async getSession(sessionId: string, signal?: AbortSignal): Promise<DefenseSession> {
    const dto = await httpRequest<DefenseSessionResponseDto>(
      `/api/v1/defense/sessions/${encodeURIComponent(sessionId)}`,
      { signal },
    );
    return mapDefenseSessionDtoToDomain(dto);
  }

  async synthesizeSpeech(
    sessionId: string,
    text?: string,
    signal?: AbortSignal,
  ): Promise<SynthesizedSpeechPayload> {
    const cleanText = text?.trim();
    const { blob, headers } = await requestBlobWithHeaders(
      `/api/v1/defense/sessions/${encodeURIComponent(sessionId)}/tts`,
      {
        method: "POST",
        headers: cleanText ? { "Content-Type": "application/json" } : undefined,
        body: cleanText ? JSON.stringify({ text: cleanText }) : undefined,
        signal,
      },
    );
    return {
      blob,
      modelUsed: headers.get("X-Tutoia-Tts-Model") ?? "",
      fallbackReason: headers.get("X-Tutoia-Tts-Fallback-Reason"),
    };
  }

  async submitAudioTurn(
    sessionId: string,
    audioBlob: Blob,
    filename: string,
    signal?: AbortSignal,
  ): Promise<TurnSubmissionResult> {
    const formData = new FormData();
    formData.append("audio", audioBlob, filename);

    const dto = await httpRequest<TurnSubmissionResponseDto>(
      `/api/v1/defense/sessions/${encodeURIComponent(sessionId)}/turns/audio`,
      {
        method: "POST",
        body: formData,
        signal,
      },
    );
    return mapTurnSubmissionDtoToDomain(dto);
  }

  async submitTextTurn(
    sessionId: string,
    text: string,
    signal?: AbortSignal,
  ): Promise<TurnSubmissionResult> {
    const dto = await httpRequest<TurnSubmissionResponseDto>(
      `/api/v1/defense/sessions/${encodeURIComponent(sessionId)}/turns/text`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal,
      },
    );
    return mapTurnSubmissionDtoToDomain(dto);
  }

  async downloadActaReport(
    sessionId: string,
    format: ActaExportFormat,
    signal?: AbortSignal,
  ): Promise<DownloadedActaFile> {
    const { blob, contentDisposition } = await requestBlobWithMeta(
      `/api/v1/defense/sessions/${encodeURIComponent(sessionId)}/report?format=${encodeURIComponent(format)}`,
      { method: "GET", signal },
    );
    const match = contentDisposition?.match(/filename="?([^"]+)"?/i);
    const fallbackName = `Acta_Sustentacion_UTS_${sessionId.slice(0, 8)}.${format}`;
    return {
      blob,
      filename: match?.[1]?.trim() || fallbackName,
    };
  }

  async listHistory(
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

  async listHumanEvaluations(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<HumanJuryEvaluation[]> {
    const dtos = await httpRequest<HumanEvaluationResponseDto[]>(
      `/api/v1/validation/sessions/${encodeURIComponent(sessionId)}/human-evaluations`,
      { signal },
    );
    return dtos.map(mapHumanEvaluationDtoToDomain);
  }

  async recordHumanEvaluation(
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

  async getConcordanceReport(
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

  async downloadConcordanceCsv(fdcType?: FdcType, signal?: AbortSignal): Promise<string> {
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
}

export const tutoiaApi = new TutoiaApiFacade();
