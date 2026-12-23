"""Router experimental aislado /api/v2/aura/live para Gemini Live bidireccional."""
from __future__ import annotations

import json
import logging
from typing import Any

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from app.application.use_cases.aura_v2_live_bridge import AuraV2LiveBridge
from app.core.container import Container
from app.domain.exceptions.fdc_exceptions import FdcDomainError
from app.domain.ports.aura_v2_live_port import AuraV2LiveConnectConfig
from app.domain.strategies.aura_v2_live_policy import build_aura_live_system_instruction
from app.presentation.api.dependencies import get_container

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
    try:
        raw_init = await websocket.receive_text()
        init_payload: dict[str, Any] = json.loads(raw_init) if raw_init else {}
        if init_payload.get("type") == "start":
            project_title = init_payload.get("project_title")
            context_summary = init_payload.get("context_summary")
        elif init_payload.get("type") == "stop":
            await websocket.close(code=1000)
            return
    except WebSocketDisconnect:
        return
    except Exception:
        pass

    config = AuraV2LiveConnectConfig(
        model=settings.V2_LIVE_MODEL,
        fallback_models=tuple(settings.v2_live_fallback_models),
        voice=settings.V2_LIVE_VOICE,
        language=settings.V2_LIVE_LANGUAGE,
        thinking_level=settings.V2_LIVE_THINKING_LEVEL,
        system_instruction=build_aura_live_system_instruction(
            project_title=project_title,
            context_summary=context_summary,
            language=settings.V2_LIVE_LANGUAGE,
        ),
        max_duration_seconds=settings.V2_LIVE_MAX_DURATION_SECONDS,
    )
    gateway = container.build_v2_live_gateway()
    bridge = AuraV2LiveBridge(gateway=gateway, config=config)

    try:
        await bridge.run(websocket)
    except WebSocketDisconnect:
        pass
    except FdcDomainError as exc:
        logger.warning("Error controlado en AURA Live WS | code=%s", exc.error_code)
        try:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": exc.error_code,
                    "message": exc.message,
                }
            )
            await websocket.close(code=4000, reason=exc.error_code)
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
