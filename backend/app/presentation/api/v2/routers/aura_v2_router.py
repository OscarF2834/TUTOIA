"""Router HTTP independiente /api/v2/aura para la experiencia conversacional V2."""
import hashlib
import secrets

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response

from app.application.dto.aura_v2_dtos import SynthesizeV2SpeechCommand
from app.application.facades.aura_v2_facade import AuraV2Facade
from app.presentation.api.dependencies import get_aura_v2_facade
from app.presentation.api.v1.schemas.fdc_http_schemas import ErrorResponseSchema
from app.presentation.api.v2.schemas.aura_v2_http_schemas import (
    V2SpeechSynthesizeRequestSchema,
)

router = APIRouter(prefix="/aura", tags=["TutoIA V2 · AURA Conversacional"])

_CLIENT_HASH_SALT = secrets.token_hex(16)

_V2_SPEECH_ERRORS = {
    422: {
        "model": ErrorResponseSchema,
        "description": "Guion no autorizado o parámetros dinámicos inválidos.",
    },
    429: {
        "model": ErrorResponseSchema,
        "description": "Límite de solicitudes de síntesis excedido.",
    },
    502: {
        "model": ErrorResponseSchema,
        "description": "Fallo del proveedor de voz; activar Web Speech API en cliente.",
    },
    504: {
        "model": ErrorResponseSchema,
        "description": "Tiempo de espera agotado; activar Web Speech API en cliente.",
    },
}


def _anonymize_client_key(request: Request) -> str:
    """Deriva un identificador efímero irreversible para control de abuso sin guardar IP cruda."""
    raw_host = request.client.host if request.client and request.client.host else "local"
    digest = hashlib.sha256(f"{_CLIENT_HASH_SALT}:{raw_host}".encode("utf-8")).hexdigest()
    return digest[:16]


@router.post(
    "/speech",
    responses=_V2_SPEECH_ERRORS,
    summary="Sintetizar un guion conversacional autorizado de AURA V2 (Edge TTS es-CO)",
)
async def synthesize_v2_aura_speech(
    payload: V2SpeechSynthesizeRequestSchema,
    request: Request,
    facade: AuraV2Facade = Depends(get_aura_v2_facade),
) -> Response:
    """Sintetiza audio MP3/WAV para un script_id autorizado sin exponer TTS arbitrario."""
    cmd = SynthesizeV2SpeechCommand(
        script_id=payload.script_id,
        params=payload.params,
        client_key=_anonymize_client_key(request),
    )
    result = await facade.synthesize_speech_async(cmd)

    exposed_headers = "X-Tutoia-Tts-Model, X-Tutoia-V2-Script-Id, X-Tutoia-Tts-Fallback-Reason"
    headers = {
        "Cache-Control": "no-store",
        "X-Tutoia-Tts-Model": result.model_used,
        "X-Tutoia-V2-Script-Id": result.script_id,
        "Access-Control-Expose-Headers": exposed_headers,
    }
    if result.fallback_reason:
        headers["X-Tutoia-Tts-Fallback-Reason"] = result.fallback_reason

    return Response(
        content=result.audio_bytes,
        media_type=result.mime_type,
        headers=headers,
    )
