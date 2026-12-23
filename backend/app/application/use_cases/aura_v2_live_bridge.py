"""Puente bidireccional y recolector de métricas correlacionadas para AURA Live."""
from __future__ import annotations

import asyncio
import base64
from collections.abc import Callable
import contextlib
import json
import logging
import time
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from app.domain.exceptions.fdc_exceptions import FdcDomainError
from app.domain.ports.aura_v2_live_port import (
    AuraV2LiveConnectConfig,
    AuraV2LiveGatewayPort,
    AuraV2LiveSessionMetrics,
    AuraV2LiveSessionPort,
)
from app.domain.strategies.aura_v2_live_policy import (
    V2_LIVE_ALLOWED_STAGES,
    classify_v2_live_user_intent,
)

StageContextResolver = Callable[
    [str, str | None, str | None],
    tuple[str, str | None, int | None, str | None],
]

logger = logging.getLogger("tutoia.v2.live.bridge")
_INTERRUPTION_DEDUP_SECONDS = 1.5
_USAGE_KEYS = (
    "prompt_tokens",
    "response_tokens",
    "total_tokens",
    "cached_tokens",
    "thoughts_tokens",
)


class AuraV2LiveBridge:
    """Orquesta el flujo bidireccional WebSocket cliente ↔ proveedor con telemetría consistente."""

    def __init__(
        self,
        gateway: AuraV2LiveGatewayPort,
        config: AuraV2LiveConnectConfig,
        stage_context_resolver: StageContextResolver | None = None,
    ) -> None:
        self._gateway = gateway
        self._config = config
        self._stage_context_resolver = stage_context_resolver
        self._current_stage: str = (config.initial_stage or "").strip().upper()
        self._metrics = AuraV2LiveSessionMetrics(
            model_used=config.model,
            voice_used=config.voice,
            academic_session_id=config.academic_session_id,
            context_prep_ms=config.context_prep_ms,
        )
        self._turn_seq = 0
        self._active_response_turn_id: int | None = None
        self._turn_anchors_mono: dict[int, float] = {}
        self._turn_received_ms: dict[int, int] = {}
        self._turn_played_recorded: set[int] = set()
        self._awaiting_first_audio = False
        self._aura_turn_has_output = False
        self._last_interruption_mono: float | None = None
        self._last_interruption_source: str | None = None
        self._last_intent_dedup: tuple[str, str, float] | None = None
        self._last_raw_usage_total: int = 0
        self._last_raw_usage_snapshot: dict[str, int] = {}
        self._pending_input_transcript: str = ""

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
                    "silence_duration_ms": self._config.silence_duration_ms,
                    "stage": self._current_stage or None,
                    "academic_session_id": self._metrics.academic_session_id,
                    "metrics": self._metrics.to_dict(),
                }
            )

            if self._config.kickoff_prompt:
                self._begin_response_cycle(count_user_turn=False)
                await live_session.send_text(self._config.kickoff_prompt)

            stop_event = asyncio.Event()
            client_task = asyncio.create_task(
                self._pump_client_to_upstream(websocket, live_session, stop_event)
            )
            upstream_task = asyncio.create_task(
                self._pump_upstream_to_client(websocket, live_session, stop_event)
            )
            timeout_task = asyncio.create_task(self._enforce_max_duration(websocket, stop_event))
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
                    "first_audio_played_ms=%s | user_turns=%d | aura_turns=%d | provider_events=%d | "
                    "interruptions=%d | usage_mode=%s | total_tokens=%d",
                    self._metrics.model_used,
                    self._metrics.voice_used,
                    self._metrics.academic_session_id or "none",
                    self._metrics.context_prep_ms,
                    self._metrics.connection_ms,
                    self._metrics.first_audio_received_ms,
                    self._metrics.first_audio_played_ms,
                    self._metrics.user_turns_count,
                    self._metrics.aura_turns_count,
                    self._metrics.provider_turn_events,
                    self._metrics.interruptions_count,
                    self._metrics.usage_mode,
                    self._metrics.usage.get("total_tokens", 0),
                )

    async def _enforce_max_duration(self, websocket: WebSocket, stop_event: asyncio.Event) -> None:
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=float(self._config.max_duration_seconds))
        except asyncio.TimeoutError:
            logger.info("AURA Live alcanzó duración máxima experimental (%ds).", self._config.max_duration_seconds)
            try:
                await websocket.send_json(
                    {
                        "type": "session_expired",
                        "reason": "MAX_DURATION_REACHED",
                        "message": "La conexión de voz en vivo alcanzó el límite de tiempo. Tu progreso académico se conserva.",
                    }
                )
            except Exception:
                pass

    def _begin_response_cycle(self, *, count_user_turn: bool = True) -> int:
        if count_user_turn:
            self._metrics.user_turns_count += 1
        self._turn_seq += 1
        turn_id = self._turn_seq
        self._active_response_turn_id = turn_id
        self._turn_anchors_mono[turn_id] = time.perf_counter()
        self._awaiting_first_audio = True
        self._aura_turn_has_output = False
        if len(self._turn_anchors_mono) > 64:
            oldest = min(self._turn_anchors_mono)
            self._turn_anchors_mono.pop(oldest, None)
            self._turn_received_ms.pop(oldest, None)
            self._turn_played_recorded.discard(oldest)
        return turn_id

    def _finalize_aura_turn_if_active(self) -> None:
        if self._aura_turn_has_output:
            self._metrics.aura_turns_count += 1
            self._aura_turn_has_output = False

    def record_usage_report(self, incoming: dict[str, int]) -> bool:
        """Registra uso distinguiendo último reporte válido y acumulado sin sobrescribir con ceros."""
        if not incoming:
            return False
        has_positive = any(int(incoming.get(k, 0) or 0) > 0 for k in _USAGE_KEYS)
        if not has_positive:
            return False

        for key in _USAGE_KEYS:
            val = incoming.get(key)
            if isinstance(val, int) and val > 0:
                self._metrics.last_usage[key] = val

        incoming_total = int(incoming.get("total_tokens") or 0)
        if incoming_total <= 0:
            incoming_total = int(incoming.get("prompt_tokens") or 0) + int(incoming.get("response_tokens") or 0)

        prev_snapshot = self._last_raw_usage_snapshot
        if prev_snapshot and all(incoming.get(k) == prev_snapshot.get(k) for k in _USAGE_KEYS if k in incoming):
            return False

        if not prev_snapshot:
            self._metrics.usage_mode = "provider_reported"
            for key in _USAGE_KEYS:
                val = int(incoming.get(key, 0) or 0)
                if val > 0:
                    self._metrics.usage[key] = val
        elif incoming_total >= self._last_raw_usage_total and int(incoming.get("prompt_tokens", 0) or 0) >= int(prev_snapshot.get("prompt_tokens", 0) or 0):
            self._metrics.usage_mode = "cumulative_monotonic"
            for key in _USAGE_KEYS:
                val = int(incoming.get(key, 0) or 0)
                if val > self._metrics.usage[key]:
                    self._metrics.usage[key] = val
        else:
            self._metrics.usage_mode = "per_turn_accumulated"
            for key in _USAGE_KEYS:
                if key == "total_tokens":
                    continue
                val = int(incoming.get(key, 0) or 0)
                if val > 0:
                    self._metrics.usage[key] += val
            if incoming_total > 0:
                self._metrics.usage["total_tokens"] += incoming_total

        self._last_raw_usage_total = max(incoming_total, self._last_raw_usage_total if self._metrics.usage_mode == "cumulative_monotonic" else incoming_total)
        self._last_raw_usage_snapshot = {k: int(incoming[k]) for k in _USAGE_KEYS if k in incoming}
        return True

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
                self._begin_response_cycle(count_user_turn=True)
                await self._emit_user_intent_if_matched(websocket, text)
                await live_session.send_text(text)
            return False

        if msg_type == "update_stage":
            await self._handle_update_stage(payload, live_session, websocket)
            return False

        if msg_type == "user_turn_end":
            # No cerrar el stream de audio durante pausas naturales: dejar que el VAD nativo
            # con silence_duration_ms configurado decida el fin real de la intervención.
            if not self._awaiting_first_audio:
                self._begin_response_cycle(count_user_turn=True)
            return False

        if msg_type == "audio_stream_end":
            self._begin_response_cycle(count_user_turn=True)
            await live_session.send_audio_stream_end()
            return False

        if msg_type == "activity_start":
            await live_session.send_activity_start()
            return False

        if msg_type == "activity_end":
            self._begin_response_cycle(count_user_turn=True)
            await live_session.send_activity_end()
            return False

        if msg_type == "interrupt":
            counted = self._record_interruption("client")
            self._finalize_aura_turn_if_active()
            self._begin_response_cycle(count_user_turn=False)
            logger.info(
                "AURA Live interrupción cliente | counted=%s | count=%d",
                counted,
                self._metrics.interruptions_count,
            )
            await live_session.interrupt()
            await websocket.send_json({"type": "metrics", "metrics": self._metrics.to_dict()})
            return False

        if msg_type == "playback_started":
            raw_turn_id = payload.get("turn_id")
            play_delay_ms = payload.get("play_delay_ms")
            resolved_turn_id = (
                int(raw_turn_id)
                if isinstance(raw_turn_id, (int, float))
                else self._active_response_turn_id
            )
            if resolved_turn_id is not None and resolved_turn_id not in self._turn_played_recorded:
                received_ms = self._turn_received_ms.get(resolved_turn_id)
                played_ms: int | None = None
                if received_ms is not None and isinstance(play_delay_ms, (int, float)) and play_delay_ms >= 0:
                    played_ms = received_ms + int(play_delay_ms)
                else:
                    raw_lat = payload.get("latency_ms")
                    if isinstance(raw_lat, (int, float)) and raw_lat >= 0:
                        played_ms = max(received_ms or 0, int(raw_lat))
                if played_ms is not None:
                    self._turn_played_recorded.add(resolved_turn_id)
                    self._metrics.first_audio_played_ms = played_ms
                    self._metrics.first_audio_played_samples_ms.append(played_ms)
                    logger.info(
                        "AURA Live primer audio reproducido | turn_id=%d | first_audio_played_ms=%d",
                        resolved_turn_id,
                        played_ms,
                    )
                    await websocket.send_json({"type": "metrics", "metrics": self._metrics.to_dict()})
            return False

        if msg_type == "stop":
            if self._pending_input_transcript:
                await self._emit_user_intent_if_matched(websocket, self._pending_input_transcript)
                self._pending_input_transcript = ""
            return True

        return False

    async def _handle_update_stage(
        self,
        payload: dict[str, Any],
        live_session: AuraV2LiveSessionPort,
        websocket: WebSocket,
    ) -> None:
        stage = str(payload.get("stage") or "").strip().upper()
        if stage not in V2_LIVE_ALLOWED_STAGES:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": "INVALID_LIVE_STAGE",
                    "message": f"La etapa Live '{stage}' no es válida.",
                }
            )
            return
        if self._stage_context_resolver is None:
            await websocket.send_json(
                {
                    "type": "context_update_requires_reconnect",
                    "stage": stage,
                    "reason": "context_resolver_unavailable",
                }
            )
            return
        raw_doc_id = payload.get("document_id")
        raw_sess_id = payload.get("session_id")
        doc_id = raw_doc_id.strip() if isinstance(raw_doc_id, str) and raw_doc_id.strip() else None
        sess_id = raw_sess_id.strip() if isinstance(raw_sess_id, str) and raw_sess_id.strip() else None
        trigger_prompt = bool(payload.get("trigger_prompt", True))

        try:
            new_instruction, kickoff_prompt, prep_ms, resolved_sid = self._stage_context_resolver(
                stage,
                doc_id,
                sess_id,
            )
        except FdcDomainError as exc:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": exc.code,
                    "message": exc.message,
                }
            )
            return
        except ValueError as exc:
            await websocket.send_json(
                {
                    "type": "error",
                    "code": "INVALID_CONTEXT_IDENTIFIER",
                    "message": str(exc),
                }
            )
            return

        updated = await live_session.update_context(new_instruction)
        self._current_stage = stage
        if prep_ms is not None:
            self._metrics.context_prep_ms = prep_ms
        if resolved_sid is not None:
            self._metrics.academic_session_id = resolved_sid

        if not updated:
            await websocket.send_json(
                {
                    "type": "context_update_requires_reconnect",
                    "stage": stage,
                    "reason": "provider_context_update_unsupported",
                }
            )
            return

        logger.info(
            "AURA Live etapa actualizada | stage=%s | academic_session_id=%s | context_prep_ms=%s",
            stage,
            self._metrics.academic_session_id or "none",
            self._metrics.context_prep_ms,
        )
        await websocket.send_json(
            {
                "type": "stage_updated",
                "stage": stage,
                "academic_session_id": self._metrics.academic_session_id,
                "metrics": self._metrics.to_dict(),
            }
        )
        if trigger_prompt and kickoff_prompt:
            self._begin_response_cycle(count_user_turn=False)
            await live_session.send_text(kickoff_prompt)

    @staticmethod
    def _merge_input_buffer(existing: str, incoming: str, mode: str) -> str:
        clean_in = incoming.strip()
        if not clean_in:
            return existing
        if mode == "revision":
            return clean_in
        clean_prev = existing.strip()
        if not clean_prev:
            return clean_in
        if clean_in == clean_prev or clean_prev.endswith(clean_in):
            return clean_prev
        if clean_in.startswith(clean_prev):
            return clean_in
        return f"{clean_prev} {clean_in}"

    async def _flush_pending_input_intent(self, websocket: WebSocket) -> None:
        if not self._pending_input_transcript:
            return
        buffered = self._pending_input_transcript
        self._pending_input_transcript = ""
        await self._emit_user_intent_if_matched(websocket, buffered)

    async def _emit_user_intent_if_matched(self, websocket: WebSocket, transcript: str) -> None:
        if not self._current_stage:
            return
        intent = classify_v2_live_user_intent(transcript, self._current_stage)
        if intent is None:
            return
        now = time.perf_counter()
        dedup_key = " ".join(transcript.lower().split())
        if (
            self._last_intent_dedup is not None
            and self._last_intent_dedup[0] == self._current_stage
            and self._last_intent_dedup[1] == dedup_key
            and (now - self._last_intent_dedup[2]) <= 2.0
        ):
            return
        self._last_intent_dedup = (self._current_stage, dedup_key, now)
        logger.info(
            "AURA Live intención detectada | stage=%s | intent=%s",
            self._current_stage,
            intent,
        )
        await websocket.send_json(
            {
                "type": "user_intent",
                "intent": intent,
                "stage": self._current_stage,
                "transcript": transcript,
            }
        )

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
                await self._flush_pending_input_intent(websocket)
                self._aura_turn_has_output = True
                turn_id = self._active_response_turn_id
                if self._awaiting_first_audio:
                    if turn_id is None:
                        turn_id = self._begin_response_cycle(count_user_turn=False)
                    anchor = self._turn_anchors_mono.get(turn_id)
                    if anchor is not None:
                        received_ms = max(0, int((time.perf_counter() - anchor) * 1000))
                        self._metrics.first_audio_received_ms = received_ms
                        self._turn_received_ms[turn_id] = received_ms
                        self._metrics.first_audio_received_samples_ms.append(received_ms)
                        logger.info(
                            "AURA Live primer audio recibido | turn_id=%d | first_audio_received_ms=%d",
                            turn_id,
                            received_ms,
                        )
                    self._awaiting_first_audio = False
                    await websocket.send_json({"type": "metrics", "metrics": self._metrics.to_dict()})
                await websocket.send_json(
                    {
                        "type": "audio_chunk",
                        "data": base64.b64encode(evt.audio_bytes).decode("ascii"),
                        "sample_rate": evt.sample_rate,
                        "turn_id": turn_id,
                    }
                )
                continue

            if evt.type == "input_transcript":
                mode = evt.transcript_mode or ("final" if evt.is_final else "delta")
                if evt.text:
                    self._pending_input_transcript = self._merge_input_buffer(
                        self._pending_input_transcript,
                        evt.text,
                        mode,
                    )
                    if evt.is_final and not self._awaiting_first_audio:
                        self._begin_response_cycle(count_user_turn=True)
                    await websocket.send_json(
                        {
                            "type": "input_transcript",
                            "text": evt.text,
                            "is_final": evt.is_final,
                            "mode": mode,
                        }
                    )
                elif evt.is_final:
                    await websocket.send_json(
                        {
                            "type": "input_transcript",
                            "text": "",
                            "is_final": True,
                            "mode": "final",
                        }
                    )
                if evt.is_final:
                    await self._flush_pending_input_intent(websocket)
                continue

            if evt.type == "output_transcript" and evt.text:
                await self._flush_pending_input_intent(websocket)
                self._aura_turn_has_output = True
                await websocket.send_json(
                    {
                        "type": "output_transcript",
                        "text": evt.text,
                        "is_final": evt.is_final,
                        "mode": evt.transcript_mode or "delta",
                    }
                )
                continue

            if evt.type == "interrupted":
                counted = self._record_interruption("provider")
                self._finalize_aura_turn_if_active()
                self._begin_response_cycle(count_user_turn=False)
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

            if evt.type in ("generation_complete", "provider_idle"):
                self._metrics.provider_turn_events += 1
                await websocket.send_json(
                    {
                        "type": "metrics",
                        "metrics": self._metrics.to_dict(),
                    }
                )
                continue

            if evt.type == "turn_complete":
                self._metrics.provider_turn_events += 1
                self._finalize_aura_turn_if_active()
                self._awaiting_first_audio = True
                await websocket.send_json(
                    {
                        "type": "turn_complete",
                        "metrics": self._metrics.to_dict(),
                    }
                )
                continue

            if evt.type == "usage" and evt.usage:
                if self.record_usage_report(evt.usage):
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
