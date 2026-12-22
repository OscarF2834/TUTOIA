"""Router HTTP independiente para sesiones de sustentación de TutoIA V2."""
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Header, Request, Response, UploadFile, status

from app.application.dto.aura_v2_dtos import SynthesizeV2SpeechResult
from app.application.dto.aura_v2_session_dtos import CreateV2DefenseSessionCommand
from app.application.dto.aura_v2_turn_dtos import SubmitV2TurnCommand
from app.application.facades.aura_v2_session_facade import AuraV2SessionFacade
from app.application.use_cases.transcribe_v2_answer import V2AnswerTranscript
from app.domain.entities.defense_enums import InputMode, JuryProfile
from app.domain.exceptions.defense_exceptions import InvalidDefenseStateTransitionError
from app.presentation.api.dependencies import get_aura_v2_session_facade
from app.presentation.api.v2.schemas.aura_v2_results_http_schemas import (
    V2DefenseResultsResponseSchema,
)
from app.presentation.api.v2.schemas.aura_v2_session_http_schemas import (
    CreateV2DefenseSessionRequestSchema,
    V2DefenseSessionResponseSchema,
)
from app.presentation.api.v2.schemas.aura_v2_turn_http_schemas import (
    SubmitV2TurnRequestSchema,
    V2TurnSubmissionResponseSchema,
)

router = APIRouter(prefix="/aura/sessions", tags=["AURA V2 Sustentación"])


def _extract_client_key(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if forwarded:
        return forwarded
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


@router.post(
    "",
    response_model=V2DefenseSessionResponseSchema,
    status_code=status.HTTP_201_CREATED,
)
def create_v2_defense_session(
    body: CreateV2DefenseSessionRequestSchema,
    response: Response,
    idempotency_key_header: str | None = Header(default=None, alias="Idempotency-Key"),
    facade: AuraV2SessionFacade = Depends(get_aura_v2_session_facade),
) -> V2DefenseSessionResponseSchema:
    """Crea una sesión V2 de 3 preguntas sobre un F-DC-125 ya analizado (idempotente)."""
    resolved_key = body.idempotency_key or (
        idempotency_key_header.strip() if idempotency_key_header and idempotency_key_header.strip() else None
    )
    view = facade.create_session(
        CreateV2DefenseSessionCommand(
            document_id=body.document_id,
            jury_profile=JuryProfile(body.jury_profile),
            max_follow_ups_per_question=body.max_follow_ups_per_question,
            idempotency_key=resolved_key,
        )
    )
    if view.idempotent_reused:
        response.status_code = status.HTTP_200_OK
    return V2DefenseSessionResponseSchema.from_view(view)


@router.get(
    "/{session_id}",
    response_model=V2DefenseSessionResponseSchema,
    status_code=status.HTTP_200_OK,
)
def get_v2_defense_session(
    session_id: UUID,
    facade: AuraV2SessionFacade = Depends(get_aura_v2_session_facade),
) -> V2DefenseSessionResponseSchema:
    """Recupera una sesión V2 activa o completada sin exponer preguntas futuras."""
    return V2DefenseSessionResponseSchema.from_view(facade.get_session(session_id))


def _build_speech_response(result: SynthesizeV2SpeechResult) -> Response:
    headers = {
        "X-Tutoia-V2-Script-Id": result.script_id,
        "X-Tutoia-Tts-Model": result.model_used,
        "X-Tutoia-Tts-Latency-Ms": str(result.latency_ms),
        "Cache-Control": "no-store",
        "Access-Control-Expose-Headers": (
            "X-Tutoia-V2-Script-Id, X-Tutoia-Tts-Model, "
            "X-Tutoia-Tts-Fallback-Reason, X-Tutoia-Tts-Latency-Ms"
        ),
    }
    if result.fallback_reason:
        headers["X-Tutoia-Tts-Fallback-Reason"] = result.fallback_reason
    return Response(content=result.audio_bytes, media_type=result.mime_type, headers=headers)


@router.post(
    "/{session_id}/speech",
    status_code=status.HTTP_200_OK,
    responses={200: {"content": {"audio/mpeg": {}}}},
)
async def synthesize_v2_session_speech(
    session_id: UUID,
    request: Request,
    facade: AuraV2SessionFacade = Depends(get_aura_v2_session_facade),
) -> Response:
    """Sintetiza únicamente la pregunta activa persistida en BD para una sesión V2."""
    result = await facade.synthesize_active_question_async(
        session_id=session_id,
        client_key=_extract_client_key(request),
    )
    return _build_speech_response(result)


@router.get(
    "/{session_id}/results",
    response_model=V2DefenseResultsResponseSchema,
    status_code=status.HTTP_200_OK,
)
def get_v2_defense_results(
    session_id: UUID,
    response: Response,
    facade: AuraV2SessionFacade = Depends(get_aura_v2_session_facade),
) -> V2DefenseResultsResponseSchema:
    """Devuelve en solo lectura los resultados finales consolidados de una sesión V2 completada."""
    response.headers["Cache-Control"] = "no-store"
    return V2DefenseResultsResponseSchema.from_view(facade.get_results(session_id))


@router.post(
    "/{session_id}/results/speech",
    status_code=status.HTTP_200_OK,
    responses={200: {"content": {"audio/mpeg": {}}}},
)
async def synthesize_v2_closing_speech(
    session_id: UUID,
    request: Request,
    facade: AuraV2SessionFacade = Depends(get_aura_v2_session_facade),
) -> Response:
    """Sintetiza exclusivamente el mensaje de cierre persistido de una sesión V2 completada."""
    result = await facade.synthesize_closing_speech_async(
        session_id=session_id,
        client_key=_extract_client_key(request),
    )
    return _build_speech_response(result)


@router.post("/{session_id}/transcriptions", response_model=V2AnswerTranscript)
def transcribe_v2_answer(
    session_id: UUID,
    request: Request,
    response: Response,
    audio: UploadFile = File(...),
    question_index: int = Form(..., ge=0, le=2),
    is_follow_up: bool = Form(...),
    facade: AuraV2SessionFacade = Depends(get_aura_v2_session_facade),
) -> V2AnswerTranscript:
    """Transcribe bajo solicitud explícita. No crea turnos ni altera la sesión."""
    response.headers["Cache-Control"] = "no-store"
    return facade.transcribe_answer(
        session_id=session_id,
        question_index=question_index,
        is_follow_up=is_follow_up,
        stream=audio.file,
        content_type=audio.content_type or "",
        client_key=_extract_client_key(request),
    )


@router.post(
    "/{session_id}/turns",
    response_model=V2TurnSubmissionResponseSchema,
    status_code=status.HTTP_201_CREATED,
)
def submit_v2_defense_turn(
    session_id: UUID,
    body: SubmitV2TurnRequestSchema,
    response: Response,
    idempotency_key_header: str | None = Header(default=None, alias="Idempotency-Key"),
    facade: AuraV2SessionFacade = Depends(get_aura_v2_session_facade),
) -> V2TurnSubmissionResponseSchema:
    """Evalúa la respuesta textual previamente transcrita y decide el siguiente paso V2."""
    body_key = body.idempotency_key.strip() if body.idempotency_key and body.idempotency_key.strip() else None
    header_key = (
        idempotency_key_header.strip()
        if idempotency_key_header and idempotency_key_header.strip()
        else None
    )
    if body_key and header_key and body_key != header_key:
        raise InvalidDefenseStateTransitionError(
            message="La cabecera Idempotency-Key no coincide con idempotency_key del cuerpo.",
            context={"session_id": str(session_id)},
        )
    resolved_key = body_key or header_key
    view = facade.submit_turn(
        SubmitV2TurnCommand(
            session_id=session_id,
            question_index=body.question_index,
            is_follow_up=body.is_follow_up,
            transcript_text=body.transcript_text,
            input_mode=InputMode(body.input_mode),
            idempotency_key=resolved_key,
        )
    )
    response.headers["Cache-Control"] = "no-store"
    if view.idempotent_reused:
        response.status_code = status.HTTP_200_OK
    return V2TurnSubmissionResponseSchema.from_view(view)
