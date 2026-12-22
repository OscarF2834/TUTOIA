import type {
  AuraV2DefenseResults, AuraV2DefenseSession, AuraV2TranscriptionRequest, AuraV2ScriptId,
  AuraV2SseEvent, AuraV2SpeechPayload, AuraV2TurnRequest, AuraV2TurnResult,
} from "@/domain/models/auraV2";
import type {
  ActaExportFormat,
  CreateDefenseSessionRequest,
  DefenseSession,
  DownloadedActaFile,
  SynthesizedSpeechPayload,
  TurnSubmissionResult,
} from "@/domain/models/defense";
import type { FdcDocumentResult, FdcType, FdcUploadRequest } from "@/domain/models/fdc";
import type {
  ConcordanceReport,
  CreateHumanEvaluationPayload,
  DefenseHistoryFilterParams,
  DefenseHistoryPage,
  HumanJuryEvaluation,
} from "@/domain/models/validation";
import type { IAuraV2ApiPort } from "@/domain/ports/auraV2ApiPort";
import type { IDefenseApi } from "@/domain/ports/defenseApiPort";
import type { IFdcApiPort } from "@/domain/ports/fdcApiPort";
import type { IValidationApi } from "@/domain/ports/validationApiPort";
import {
  requestV2CreateDefenseSession,
  requestV2FdcUploadStream,
  requestV2GetDefenseSession,
  requestV2SessionSpeechSynthesis,
  requestV2Transcription,
  requestV2SpeechSynthesis,
} from "@/infrastructure/api/auraV2ApiClient";
import { requestV2SubmitTurn } from "@/infrastructure/api/auraV2TurnApiClient";
import {
  requestV2ClosingSpeechSynthesis, requestV2DefenseResults,
} from "@/infrastructure/api/auraV2ResultsApiClient";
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
  requestConcordanceCsvDownload,
  requestConcordanceReport,
  requestDefenseHistory,
  requestHumanEvaluations,
  submitHumanEvaluation,
} from "@/infrastructure/api/validationApiClient";

export class TutoiaApiFacade
  implements IFdcApiPort, IDefenseApi, IValidationApi, IAuraV2ApiPort
{
  async uploadFdc(request: FdcUploadRequest, signal?: AbortSignal): Promise<FdcDocumentResult> {
    const formData = new FormData();
    formData.append("file", request.file);
    formData.append("fdc_type", request.fdcType);
    const trimmedProgram = request.academicProgram?.trim();
    if (trimmedProgram) formData.append("academic_program", trimmedProgram);
    if (request.modality) formData.append("modality", request.modality);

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
      { method: "POST", body: formData, signal },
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
    return { blob, filename: match?.[1]?.trim() || fallbackName };
  }

  listHistory(
    params: DefenseHistoryFilterParams = {},
    signal?: AbortSignal,
  ): Promise<DefenseHistoryPage> {
    return requestDefenseHistory(params, signal);
  }

  listHumanEvaluations(sessionId: string, signal?: AbortSignal): Promise<HumanJuryEvaluation[]> {
    return requestHumanEvaluations(sessionId, signal);
  }

  recordHumanEvaluation(
    sessionId: string,
    payload: CreateHumanEvaluationPayload,
    signal?: AbortSignal,
  ): Promise<HumanJuryEvaluation> {
    return submitHumanEvaluation(sessionId, payload, signal);
  }

  getConcordanceReport(fdcType?: FdcType, signal?: AbortSignal): Promise<ConcordanceReport> {
    return requestConcordanceReport(fdcType, signal);
  }

  downloadConcordanceCsv(fdcType?: FdcType, signal?: AbortSignal): Promise<string> {
    return requestConcordanceCsvDownload(fdcType, signal);
  }

  synthesizeV2Speech(
    scriptId: AuraV2ScriptId,
    params: Readonly<Record<string, string>> = {},
    signal?: AbortSignal,
  ): Promise<AuraV2SpeechPayload> {
    return requestV2SpeechSynthesis(scriptId, params, signal);
  }

  streamFdcAnalysis(
    file: File,
    onEvent: (event: AuraV2SseEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    return requestV2FdcUploadStream(file, onEvent, signal);
  }

  createV2DefenseSession(
    documentId: string,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<AuraV2DefenseSession> {
    return requestV2CreateDefenseSession(documentId, idempotencyKey, signal);
  }

  getV2DefenseSession(sessionId: string, signal?: AbortSignal): Promise<AuraV2DefenseSession> {
    return requestV2GetDefenseSession(sessionId, signal);
  }

  transcribeV2Answer(request: AuraV2TranscriptionRequest, signal?: AbortSignal): Promise<string> {
    return requestV2Transcription(request, signal);
  }

  synthesizeV2SessionSpeech(sessionId: string, signal?: AbortSignal): Promise<AuraV2SpeechPayload> {
    return requestV2SessionSpeechSynthesis(sessionId, signal);
  }

  submitV2Turn(request: AuraV2TurnRequest, signal?: AbortSignal): Promise<AuraV2TurnResult> {
    return requestV2SubmitTurn(request, signal);
  }

  getV2DefenseResults(sessionId: string, signal?: AbortSignal): Promise<AuraV2DefenseResults> {
    return requestV2DefenseResults(sessionId, signal);
  }

  synthesizeV2ClosingSpeech(sessionId: string, signal?: AbortSignal): Promise<AuraV2SpeechPayload> {
    return requestV2ClosingSpeechSynthesis(sessionId, signal);
  }
}

export const tutoiaApi = new TutoiaApiFacade();
