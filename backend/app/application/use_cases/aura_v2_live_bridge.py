"""Puente bidireccional y recolector de métricas para AURA Live experimental."""
from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import logging
import time
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from app.domain.ports.aura_v2_live_port import (
    AuraV2LiveConnectConfig,
    AuraV2LiveGatewayPort,
    AuraV2LiveSessionMetrics,
    AuraV2LiveSessionPort,
)

logger = logging.getLogger("tutoia.v2.live.bridge")
_INTERRUPTION_DEDUP_SECONDS = 1.5


class AuraV2LiveBridge:
    """Orquesta el flujo bidireccional WebSocket cliente ↔ proveedor con telemetría segura."""

    def __init__(
        self,
        gateway: AuraV2LiveGatewayPort,
        config: AuraV2LiveConnectConfig,
    ) -> None:
        self._gateway = gateway
        self._config = config
        self._metrics = AuraV2LiveSessionMetrics(
            model_used=config.model,
            voice_used=config.voice,
            academic_session_id=config.academic_session_id,
            context_prep_ms=config.context_prep_ms,
        )
        self._last_turn_end_mono: float | None = None
        self._awaiting_first_audio = False
        self._last_interruption_mono: float | None = None
        self._last_interruption_source: str | None = None

    @property
    def metrics(self) -> AuraV2LiveSessionMetrics:
        """Acceso de solo lectura a las métricas de la sesión."""
        return self._metrics

    async def run(self, websocket: WebSocket) -> None:
        """Conecta al proveedor, bombea audio/eventos bidireccionalmente y libera recursos."""
        connect_started = time.perf_counter()
        async with self._gateway.connect(self._config) as live_session:
            self._metrics.model_used = live_session.model_used
            self._metrics.connection_ms = max(0, int((time.perf_counter() - connect_started) * 1000))
            logger.info(
                "AURA Live conectada | model=%s | voice=%s | academic_session_id=%s | context_prep_ms=%s | connection_ms=%d",
                self._metrics.model_used,
                self._metrics.voice_used,
                self._metrics.academic_session_id or "none",
                self._metrics.context_prep_ms,
                self._metrics.connection_ms,
            )
            await websocket.send_json(
                {
                    "type": "ready",
                    "model_used": self._metrics.model_used,
                    "voice_used": self._metrics.voice_used,
                    "language": self._config.language,
                    "academic_session_id": self._metrics.academic_session_id,
                    "metrics": self._metrics.to_dict(),
                }
            )

            if self._config.kickoff_prompt:
                self._mark_turn_end()
                await live_session.send_text(self._config.kickoff_prompt)

            stop_event = asyncio.Event()
            client_task = asyncio.create_task(
                self._pump_client_to_upstream(websocket, live_session, stop_event)
            )
            upstream_task = asyncio.create_task(
                self._pump_upstream_to_client(websocket, live_session, stop_event)
            )
            timeout_task = asyncio.create_task(
                self._enforce_max_duration(stop_event)
            )
            try:
                _done, pending = await asyncio.wait(
                    {client_task, upstream_task, timeout_task},
                    return_when=asyncio.FIRST_COMPLETED,
                )
                stop_event.set()
                for task in pending:
                    task.cancel()
                    with contextlib.suppress(asyncio.CancelledError):
                        await task
                # Propagar errores no cancelados si ocurrieron en la tarea finalizada.
                for task in _done:
                    if not task.cancelled():
                        exc = task.exception()
                        if exc is not None and not isinstance(exc, WebSocketDisconnect):
                            raise exc
            finally:
                stop_event.set()
                await live_session.close()
                logger.info(
                    "AURA Live finalizada | model=%s | voice=%s | academic_session_id=%s | "
                    "context_prep_ms=%s | connection_ms=%s | first_audio_received_ms=%s | "
                    "first_audio_played_ms=%s | turns=%d | interruptions=%d | total_tokens=%d",
                    self._metrics.model_used,
                    self._metrics.voice_used,
                    self._metrics.academic_session_id or "none",
                    self._metrics.context_prep_ms,
                    self._metrics.connection_ms,
                    self._metrics.first_audio_received_ms,
                    self._metrics.first_audio_played_ms,
                    self._metrics.turns_completed,
                    self._metrics.interruptions_count,
                    self._metrics.usage.get("total_tokens", 0),
                )

    async def _enforce_max_duration(self, stop_event: asyncio.Event) -> None:
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=float(self._config.max_duration_seconds))
        except asyncio.TimeoutError:
            logger.info("AURA Live alcanzó duración máxima experimental (%ds).", self._config.max_duration_seconds)

    async def _pump_client_to_upstream(
        self,
        websocket: WebSocket,
        live_session: AuraV2LiveSessionPort,
        stop_event: asyncio.Event,
    ) -> None:
        while not stop_event.is_set():
            try:
                msg = await websocket.receive()
            except WebSocketDisconnect:
                stop_event.set()
                return
            if msg.get("type") == "websocket.disconnect":
                stop_event.set()
                return
            raw_bytes = msg.get("bytes")
            if isinstance(raw_bytes, (bytes, bytearray)) and raw_bytes:
                await live_session.send_audio(bytes(raw_bytes))
                continue
            raw_text = msg.get("text")
            if not raw_text:
                continue
            try:
                payload = json.loads(raw_text)
            except json.JSONDecodeError:
                continue
            should_stop = await self._handle_client_json(payload, live_session, websocket)
            if should_stop:
                stop_event.set()
                return

    async def _handle_client_json(
        self,
        payload: dict[str, Any],
        live_session: AuraV2LiveSessionPort,
        websocket: WebSocket,
    ) -> bool:
        msg_type = str(payload.get("type") or "").strip()
        if msg_type == "audio_chunk":
            b64 = payload.get("data")
            if isinstance(b64, str) and b64:
                try:
                    pcm = base64.b64decode(b64, validate=True)
                except Exception:
                    return False
                if pcm:
                    await live_session.send_audio(pcm)
            return False

        if msg_type == "text_turn":
            text = str(payload.get("text") or "").strip()
            if text:
                self._mark_turn_end()
                await live_session.send_text(text)
            return False

        if msg_type == "user_turn_end" or msg_type == "audio_stream_end":
            self._mark_turn_end()
            await live_session.send_audio_stream_end()
            return False

        if msg_type == "activity_start":
            await live_session.send_activity_start()
            return False

        if msg_type == "activity_end":
            self._mark_turn_end()
            await live_session.send_activity_end()
            return False

        if msg_type == "interrupt":
            counted = self._record_interruption("client")
            self._awaiting_first_audio = True
            self._last_turn_end_mono = time.perf_counter()
            logger.info(
                "AURA Live interrupción cliente | counted=%s | count=%d",
                counted,
                self._metrics.interruptions_count,
            )
            await live_session.interrupt()
            await websocket.send_json({"type": "metrics", "metrics": self._metrics.to_dict()})
            return False

        if msg_type == "playback_started":
            played_ms = payload.get("latency_ms")
            if isinstance(played_ms, (int, float)) and played_ms >= 0:
                self._metrics.first_audio_played_ms = int(played_ms)
            elif self._last_turn_end_mono is not None:
                self._metrics.first_audio_played_ms = max(
                    0, int((time.perf_counter() - self._last_turn_end_mono) * 1000)
                )
            logger.info(
                "AURA Live primer audio reproducido | first_audio_played_ms=%s",
                self._metrics.first_audio_played_ms,
            )
            await websocket.send_json({"type": "metrics", "metrics": self._metrics.to_dict()})
            return False

        if msg_type == "stop":
            return True

        return False

    def _record_interruption(self, source: str) -> bool:
        """Evita contar doble una misma interrupción cuando cliente y VAD del proveedor coinciden."""
        now = time.perf_counter()
        if (
            self._last_interruption_mono is not None
            and self._last_interruption_source is not None
            and self._last_interruption_source != source
            and (now - self._last_interruption_mono) <= _INTERRUPTION_DEDUP_SECONDS
        ):
            self._last_interruption_mono = now
            self._last_interruption_source = source
            return False
        self._last_interruption_mono = now
        self._last_interruption_source = source
        self._metrics.interruptions_count += 1
        return True

    def _mark_turn_end(self) -> None:
        self._last_turn_end_mono = time.perf_counter()
        self._awaiting_first_audio = True
        logger.debug("AURA Live fin de intervención registrado")

    async def _pump_upstream_to_client(
        self,
        websocket: WebSocket,
        live_session: AuraV2LiveSessionPort,
        stop_event: asyncio.Event,
    ) -> None:
        async for evt in live_session.receive_events():
            if stop_event.is_set():
                return
            if evt.type == "audio" and evt.audio_bytes:
                if self._awaiting_first_audio:
                    if self._last_turn_end_mono is not None:
                        self._metrics.first_audio_received_ms = max(
                            0, int((time.perf_counter() - self._last_turn_end_mono) * 1000)
                        )
                    self._awaiting_first_audio = False
                    logger.info(
                        "AURA Live primer audio recibido | first_audio_received_ms=%s",
                        self._metrics.first_audio_received_ms,
                    )
                    await websocket.send_json({"type": "metrics", "metrics": self._metrics.to_dict()})
                await websocket.send_json(
                    {
                        "type": "audio_chunk",
                        "data": base64.b64encode(evt.audio_bytes).decode("ascii"),
                        "sample_rate": evt.sample_rate,
                    }
                )
                continue

            if evt.type == "input_transcript" and evt.text:
                if evt.is_final and not self._awaiting_first_audio:
                    self._mark_turn_end()
                await websocket.send_json(
                    {
                        "type": "input_transcript",
                        "text": evt.text,
                        "is_final": evt.is_final,
                    }
                )
                continue

            if evt.type == "output_transcript" and evt.text:
                await websocket.send_json(
                    {
                        "type": "output_transcript",
                        "text": evt.text,
                        "is_final": evt.is_final,
                    }
                )
                continue

            if evt.type == "interrupted":
                counted = self._record_interruption("provider")
                self._awaiting_first_audio = True
                self._last_turn_end_mono = time.perf_counter()
                logger.info(
                    "AURA Live interrupción proveedor | counted=%s | count=%d",
                    counted,
                    self._metrics.interruptions_count,
                )
                await websocket.send_json(
                    {
                        "type": "interrupted",
                        "metrics": self._metrics.to_dict(),
                    }
                )
                continue

            if evt.type == "turn_complete":
                self._metrics.turns_completed += 1
                self._awaiting_first_audio = True
                await websocket.send_json(
                    {
                        "type": "turn_complete",
                        "metrics": self._metrics.to_dict(),
                    }
                )
                continue

            if evt.type == "usage" and evt.usage:
                self._metrics.usage.update(evt.usage)
                await websocket.send_json(
                    {
                        "type": "metrics",
                        "metrics": self._metrics.to_dict(),
                    }
                )
                continue

            if evt.type == "error":
                await websocket.send_json(
                    {
                        "type": "error",
                        "code": evt.error_code or "LIVE_PROVIDER_ERROR",
                        "message": evt.error_message or "Error en el proveedor Gemini Live.",
                    }
                )
