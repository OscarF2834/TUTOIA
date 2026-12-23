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
    V2_LIVE_ALLOWED_STAGES,
    build_aura_live_academic_system_instruction,
    build_aura_live_kickoff_prompt,
    build_aura_live_stage_kickoff,
    build_aura_live_stage_system_instruction,
    build_aura_live_system_instruction,
)
from app.presentation.api.dependencies import get_container, get_db_session

router = APIRouter(prefix="/aura/live", tags=["TutoIA V2 · AURA Live Experimental"])
logger = logging.getLogger("tutoia.v2.live.router")


class V2LiveStatusResponseSchema(BaseModel):
    """Estado público de disponibilidad del laboratorio y modo nativo AURA Live."""

    enabled: bool
    native_enabled: bool
    mock_mode: bool
    model: str
    fallback_models: list[str]
    voice: str
    language: str
    ws_path: str
    max_duration_seconds: int
    silence_duration_ms: int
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


def _resolve_stage_context(
    container: Container,
    stage: str,
    raw_document_id: str | None,
    raw_session_id: str | None,
) -> tuple[str, str | None, int | None, str | None]:
    """Resuelve contexto de solo lectura para una etapa V2 sin re-analizar ni mutar BD."""
    normalized = stage.strip().upper()
    language = container.settings.V2_LIVE_LANGUAGE

    if normalized == "DEFENSE_EVALUATING":
        # No consultar PrepareV2LiveAcademicContextUseCase aquí porque EVALUATING_TURN
        # mantiene el lock transaccional y respondería 409.
        resolved_sid: str | None = None
        if raw_session_id:
            resolved_sid = str(UUID(raw_session_id))
        return (
            build_aura_live_stage_system_instruction(normalized, language=language),
            build_aura_live_stage_kickoff(normalized),
            None,
            resolved_sid,
        )

    if normalized == "DEFENSE_COMPLETED":
        if not raw_session_id:
            raise ValueError("La etapa DEFENSE_COMPLETED requiere un session_id académico válido.")
        parsed_session_id = UUID(raw_session_id)
        with container.session_factory() as db:
            completed_ctx = container.prepare_v2_live_completed_context_uc(db).execute(parsed_session_id)
        return (
            build_aura_live_stage_system_instruction(
                normalized,
                completed_ctx=completed_ctx,
                language=language,
            ),
            build_aura_live_stage_kickoff(normalized, completed_ctx=completed_ctx),
            completed_ctx.prep_latency_ms,
            str(completed_ctx.session_id),
        )

    if normalized == "DEFENSE_QUESTION" or raw_session_id is not None:
        if not raw_session_id:
            raise ValueError("La etapa DEFENSE_QUESTION requiere un session_id académico válido.")
        parsed_session_id = UUID(raw_session_id)
        with container.session_factory() as db:
            academic_ctx = container.prepare_v2_live_context_uc(db).execute(parsed_session_id)
        return (
            build_aura_live_academic_system_instruction(academic_ctx, language=language),
            build_aura_live_kickoff_prompt(academic_ctx),
            academic_ctx.prep_latency_ms,
            str(academic_ctx.session_id),
        )

    if normalized in ("SUMMARY", "CONFIRMATION"):
        if not raw_document_id:
            raise ValueError(f"La etapa {normalized} requiere un document_id F-DC-125 válido.")
        parsed_doc_id = UUID(raw_document_id)
        with container.session_factory() as db:
            doc_ctx = container.prepare_v2_live_document_context_uc(db).execute(parsed_doc_id)
        return (
            build_aura_live_stage_system_instruction(
                normalized,
                document_ctx=doc_ctx,
                language=language,
            ),
            build_aura_live_stage_kickoff(normalized, document_ctx=doc_ctx),
            doc_ctx.prep_latency_ms,
            None,
        )

    return (
        build_aura_live_stage_system_instruction(normalized, language=language),
        build_aura_live_stage_kickoff(normalized),
        None,
        None,
    )


@router.get(
    "/status",
    response_model=V2LiveStatusResponseSchema,
    summary="Consultar disponibilidad y configuración pública de AURA Live experimental",
)
def get_v2_live_status(
    container: Container = Depends(get_container),
) -> V2LiveStatusResponseSchema:
    """Retorna el estado de las banderas sin exponer credenciales."""
    s = container.settings
    return V2LiveStatusResponseSchema(
        enabled=bool(s.V2_LIVE_ENABLED),
        native_enabled=bool(s.V2_LIVE_ENABLED and s.V2_LIVE_NATIVE_ENABLED),
        mock_mode=bool(s.V2_LIVE_USE_MOCK),
        model=s.V2_LIVE_MODEL,
        fallback_models=s.v2_live_fallback_models,
        voice=s.V2_LIVE_VOICE,
        language=s.V2_LIVE_LANGUAGE,
        ws_path="/api/v2/aura/live/ws",
        max_duration_seconds=s.V2_LIVE_MAX_DURATION_SECONDS,
        silence_duration_ms=s.V2_LIVE_SILENCE_DURATION_MS,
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
    """WebSocket bidireccional para conversación en tiempo real (/v2/live-lab y /#/v2 nativo)."""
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
    raw_document_id: str | None = None
    raw_stage: str | None = None
    mode = "lab"
    trigger_prompt = True

    try:
        raw_init = await websocket.receive_text()
        init_payload: dict[str, Any] = json.loads(raw_init) if raw_init else {}
        if init_payload.get("type") == "start":
            project_title = init_payload.get("project_title")
            context_summary = init_payload.get("context_summary")
            raw_mode = init_payload.get("mode")
            if isinstance(raw_mode, str) and raw_mode.strip().lower() == "native":
                mode = "native"
            sid = init_payload.get("session_id")
            if isinstance(sid, str) and sid.strip():
                raw_session_id = sid.strip()
            did = init_payload.get("document_id")
            if isinstance(did, str) and did.strip():
                raw_document_id = did.strip()
            stg = init_payload.get("stage")
            if isinstance(stg, str) and stg.strip():
                raw_stage = stg.strip().upper()
            if "trigger_prompt" in init_payload:
                trigger_prompt = bool(init_payload.get("trigger_prompt"))
        elif init_payload.get("type") == "stop":
            await websocket.close(code=1000)
            return
    except WebSocketDisconnect:
        return
    except Exception:
        pass

    if mode == "native" and not settings.V2_LIVE_NATIVE_ENABLED:
        await websocket.send_json(
            {
                "type": "error",
                "code": "V2_LIVE_NATIVE_DISABLED",
                "message": "AURA Live nativo en V2 está deshabilitado (V2_LIVE_NATIVE_ENABLED=false).",
            }
        )
        await websocket.close(code=4003, reason="V2_LIVE_NATIVE_DISABLED")
        return

    kickoff_prompt: str | None = None
    context_prep_ms: int | None = None
    academic_session_id: str | None = None
    initial_stage: str | None = None

    if raw_stage is not None:
        if raw_stage not in V2_LIVE_ALLOWED_STAGES:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": "INVALID_LIVE_STAGE",
                    "message": f"La etapa Live '{raw_stage}' no es válida.",
                }
            )
            await websocket.close(code=4004, reason="INVALID_LIVE_STAGE")
            return
        try:
            (
                system_instruction,
                resolved_kickoff,
                context_prep_ms,
                academic_session_id,
            ) = _resolve_stage_context(container, raw_stage, raw_document_id, raw_session_id)
            kickoff_prompt = resolved_kickoff if trigger_prompt else None
            initial_stage = raw_stage
        except ValueError as exc:
            err_code = "INVALID_SESSION_ID" if raw_session_id else "INVALID_DOCUMENT_ID"
            await websocket.send_json({"type": "error", "code": err_code, "message": str(exc)})
            await websocket.close(code=4004, reason=err_code)
            return
        except FdcDomainError as exc:
            close_code = 4009 if isinstance(exc, InvalidDefenseStateTransitionError) else 4004
            await websocket.send_json({"type": "error", "code": exc.code, "message": exc.message})
            await websocket.close(code=close_code, reason=exc.code)
            return
    elif raw_session_id is not None:
        try:
            UUID(raw_session_id)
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
            (
                system_instruction,
                kickoff_prompt,
                context_prep_ms,
                academic_session_id,
            ) = _resolve_stage_context(container, "DEFENSE_QUESTION", None, raw_session_id)
            initial_stage = "DEFENSE_QUESTION"
        except FdcDomainError as exc:
            close_code = 4009 if isinstance(exc, InvalidDefenseStateTransitionError) else 4004
            await websocket.send_json({"type": "error", "code": exc.code, "message": exc.message})
            await websocket.close(code=close_code, reason=exc.code)
            return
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
        silence_duration_ms=settings.V2_LIVE_SILENCE_DURATION_MS,
        kickoff_prompt=kickoff_prompt,
        context_prep_ms=context_prep_ms,
        academic_session_id=academic_session_id,
        initial_stage=initial_stage,
    )
    gateway = container.build_v2_live_gateway()
    bridge = AuraV2LiveBridge(
        gateway=gateway,
        config=config,
        stage_context_resolver=lambda stg, doc_id, sess_id: _resolve_stage_context(
            container, stg, doc_id, sess_id
        ),
    )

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
