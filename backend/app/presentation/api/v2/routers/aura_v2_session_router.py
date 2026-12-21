"""Router HTTP independiente para sesiones de sustentación de TutoIA V2."""
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response, status

from app.application.dto.aura_v2_session_dtos import CreateV2DefenseSessionCommand
from app.application.facades.aura_v2_session_facade import AuraV2SessionFacade
from app.domain.entities.defense_enums import JuryProfile
from app.presentation.api.dependencies import get_aura_v2_session_facade
from app.presentation.api.v2.schemas.aura_v2_session_http_schemas import (
    CreateV2DefenseSessionRequestSchema,
    V2DefenseSessionResponseSchema,
)

router = APIRouter(prefix="/aura/sessions", tags=["AURA V2 Sustentación"])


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
