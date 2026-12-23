"""Router experimental aislado /api/v2/aura/live para Gemini Live bidireccional."""
from __future__ import annotations

import json
import logging
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.application.use_cases.aura_v2_live_bridge import AuraV2LiveBridge
from app.core.container import Container
from app.domain.exceptions.defense_exceptions import InvalidDefenseStateTransitionError
from app.domain.exceptions.fdc_exceptions import FdcDomainError
from app.domain.ports.aura_v2_live_port import AuraV2LiveConnectConfig
from app.domain.strategies.aura_v2_live_policy import (
    build_aura_live_academic_system_instruction,
    build_aura_live_kickoff_prompt,
    build_aura_live_system_instruction,
)
from app.presentation.api.dependencies import get_container, get_db_session

router = APIRouter(prefix="/aura/live", tags=["TutoIA V2 · AURA Live Experimental"])
logger = logging.getLogger("tutoia.v2.live.router")


class V2LiveStatusResponseSchema(BaseModel):
    """Estado público de disponibilidad del laboratorio experimental AURA Live."""

    enabled: bool
    mock_mode: bool
    model: str
    fallback_models: list[str]
    voice: str
    language: str
    ws_path: str
    api_key_configured: bool


class V2LiveAcademicContextPreviewSchema(BaseModel):
    """Vista pública segura de la sesión académica V2 vinculada a AURA Live."""

    session_id: UUID
    document_id: UUID
    project_title: str
    authors_greeting: str
    jury_profile: str
    state: str
    active_question_index: int
    total_questions: int
    active_thematic_axis: str
    active_question_text: str
    active_source_section: str
    is_follow_up: bool
    history_turns_count: int
    prep_latency_ms: int


@router.get(
    "/status",
    response_model=V2LiveStatusResponseSchema,
    summary="Consultar disponibilidad y configuración pública de AURA Live experimental",
)
def get_v2_live_status(
    container: Container = Depends(get_container),
) -> V2LiveStatusResponseSchema:
    """Retorna el estado del feature flag sin exponer credenciales."""
    s = container.settings
    return V2LiveStatusResponseSchema(
        enabled=bool(s.V2_LIVE_ENABLED),
        mock_mode=bool(s.V2_LIVE_USE_MOCK),
        model=s.V2_LIVE_MODEL,
        fallback_models=s.v2_live_fallback_models,
        voice=s.V2_LIVE_VOICE,
        language=s.V2_LIVE_LANGUAGE,
        ws_path="/api/v2/aura/live/ws",
        api_key_configured=bool(s.GEMINI_API_KEY.strip()),
    )


@router.get(
    "/context/{session_id}",
    response_model=V2LiveAcademicContextPreviewSchema,
    summary="Previsualizar en solo lectura el contexto académico V2 para AURA Live",
)
def get_v2_live_academic_context_preview(
    session_id: UUID,
    container: Container = Depends(get_container),
    db: Session = Depends(get_db_session),
) -> V2LiveAcademicContextPreviewSchema:
    """Valida la sesión académica V2 y expone datos públicos sin alterar estado ni BD."""
    if not container.settings.V2_LIVE_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="AURA Live experimental está deshabilitado (V2_LIVE_ENABLED=false).",
        )
    ctx = container.prepare_v2_live_context_uc(db).execute(session_id)
    return V2LiveAcademicContextPreviewSchema(
        session_id=ctx.session_id,
        document_id=ctx.document_id,
        project_title=ctx.project_title,
        authors_greeting=ctx.authors_greeting,
        jury_profile=ctx.jury_profile,
        state=ctx.session_state,
        active_question_index=ctx.active_question_index,
        total_questions=ctx.total_questions,
        active_thematic_axis=ctx.active_thematic_axis,
        active_question_text=ctx.active_question_text,
        active_source_section=ctx.active_source_section,
        is_follow_up=ctx.is_follow_up,
        history_turns_count=len(ctx.recent_turns),
        prep_latency_ms=ctx.prep_latency_ms,
    )


@router.websocket("/ws")
async def aura_v2_live_websocket(websocket: WebSocket) -> None:
    """WebSocket bidireccional aislado para conversación en tiempo real con AURA Live."""
    container: Container = websocket.app.state.container
    settings = container.settings
    await websocket.accept()

    if not settings.V2_LIVE_ENABLED:
        await websocket.send_json(
            {
                "type": "error",
                "code": "V2_LIVE_DISABLED",
                "message": "AURA Live experimental está deshabilitado (V2_LIVE_ENABLED=false).",
            }
        )
        await websocket.close(code=4003, reason="V2_LIVE_DISABLED")
        return

    project_title: str | None = None
    context_summary: str | None = None
    raw_session_id: str | None = None
    try:
        raw_init = await websocket.receive_text()
        init_payload: dict[str, Any] = json.loads(raw_init) if raw_init else {}
        if init_payload.get("type") == "start":
            project_title = init_payload.get("project_title")
            context_summary = init_payload.get("context_summary")
            sid = init_payload.get("session_id")
            if isinstance(sid, str) and sid.strip():
                raw_session_id = sid.strip()
        elif init_payload.get("type") == "stop":
            await websocket.close(code=1000)
            return
    except WebSocketDisconnect:
        return
    except Exception:
        pass

    kickoff_prompt: str | None = None
    context_prep_ms: int | None = None
    academic_session_id: str | None = None

    if raw_session_id is not None:
        try:
            parsed_session_id = UUID(raw_session_id)
        except ValueError:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": "INVALID_SESSION_ID",
                    "message": "El identificador de sesión académica V2 no es un UUID válido.",
                }
            )
            await websocket.close(code=4004, reason="INVALID_SESSION_ID")
            return

        try:
            with container.session_factory() as db:
                academic_ctx = container.prepare_v2_live_context_uc(db).execute(parsed_session_id)
        except FdcDomainError as exc:
            close_code = 4009 if isinstance(exc, InvalidDefenseStateTransitionError) else 4004
            await websocket.send_json(
                {
                    "type": "error",
                    "code": exc.code,
                    "message": exc.message,
                }
            )
            await websocket.close(code=close_code, reason=exc.code)
            return

        system_instruction = build_aura_live_academic_system_instruction(
            academic_ctx,
            language=settings.V2_LIVE_LANGUAGE,
        )
        kickoff_prompt = build_aura_live_kickoff_prompt(academic_ctx)
        context_prep_ms = academic_ctx.prep_latency_ms
        academic_session_id = str(academic_ctx.session_id)
    else:
        system_instruction = build_aura_live_system_instruction(
            project_title=project_title,
            context_summary=context_summary,
            language=settings.V2_LIVE_LANGUAGE,
        )

    config = AuraV2LiveConnectConfig(
        model=settings.V2_LIVE_MODEL,
        fallback_models=tuple(settings.v2_live_fallback_models),
        voice=settings.V2_LIVE_VOICE,
        language=settings.V2_LIVE_LANGUAGE,
        thinking_level=settings.V2_LIVE_THINKING_LEVEL,
        system_instruction=system_instruction,
        max_duration_seconds=settings.V2_LIVE_MAX_DURATION_SECONDS,
        kickoff_prompt=kickoff_prompt,
        context_prep_ms=context_prep_ms,
        academic_session_id=academic_session_id,
    )
    gateway = container.build_v2_live_gateway()
    bridge = AuraV2LiveBridge(gateway=gateway, config=config)

    try:
        await bridge.run(websocket)
    except WebSocketDisconnect:
        pass
    except FdcDomainError as exc:
        logger.warning("Error controlado en AURA Live WS | code=%s", exc.code)
        try:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": exc.code,
                    "message": exc.message,
                }
            )
            await websocket.close(code=4000, reason=exc.code)
        except Exception:
            pass
    except Exception as exc:
        logger.warning("Error inesperado en AURA Live WS | detail=%s", type(exc).__name__)
        try:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": "LIVE_SESSION_ERROR",
                    "message": "Se interrumpió la conexión experimental de AURA Live.",
                }
            )
            await websocket.close(code=1011)
        except Exception:
            pass
