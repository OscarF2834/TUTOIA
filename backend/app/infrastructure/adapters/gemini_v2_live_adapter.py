"""Adaptadores WebSocket bidireccionales para AURA Live experimental (Gemini Live 1 + Mock)."""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
import logging
import math
import struct
from typing import Any

from app.domain.exceptions.fdc_exceptions import (
    AiProviderNotConfiguredError,
    AiProviderUnavailableError,
)
from app.domain.ports.aura_v2_live_port import (
    AuraV2LiveConnectConfig,
    AuraV2LiveGatewayPort,
    AuraV2LiveSessionPort,
    LiveServerEvent,
)

logger = logging.getLogger("tutoia.ai.v2.live")


def _is_empty_leading_pcm(chunk: bytes) -> bool:
    """Descarta fragmentos PCM vacíos o <= 4 bytes en cero antes de emitir audio/métricas."""
    if not chunk:
        return True
    return len(chunk) <= 4 and not any(chunk)


def _extract_usage_dict(usage_meta: Any) -> dict[str, int] | None:
    """Extrae únicamente campos válidos y no nulos; ignora reportes completamente en cero."""
    if usage_meta is None:
        return None
    mapping = {
        "prompt_tokens": getattr(usage_meta, "prompt_token_count", None),
        "response_tokens": getattr(usage_meta, "response_token_count", None),
        "total_tokens": getattr(usage_meta, "total_token_count", None),
        "cached_tokens": getattr(usage_meta, "cached_content_token_count", None),
        "thoughts_tokens": getattr(usage_meta, "thoughts_token_count", None),
    }
    parsed: dict[str, int] = {}
    for key, raw_val in mapping.items():
        if raw_val is not None:
            val = int(raw_val)
            if val >= 0:
                parsed[key] = val
    if not parsed:
        return None
    if parsed.get("total_tokens", 0) == 0:
        computed = parsed.get("prompt_tokens", 0) + parsed.get("response_tokens", 0)
        if computed > 0:
            parsed["total_tokens"] = computed
    if not any(v > 0 for v in parsed.values()):
        return None
    return parsed


def _pcm_rms(pcm_16k: bytes) -> float:
    sample_count = len(pcm_16k) // 2
    if sample_count <= 0:
        return 0.0
    samples = struct.unpack(f"<{sample_count}h", pcm_16k[: sample_count * 2])
    sq = sum(s * s for s in samples)
    return math.sqrt(sq / sample_count) / 32768.0


def _synthesize_tone_pcm_24k(duration_ms: int = 240, freq_hz: float = 440.0) -> bytes:
    """Genera PCM 24 kHz 16-bit LE mono suave solo para pruebas offline en modo mock."""
    sample_rate = 24000
    total_samples = int(sample_rate * duration_ms / 1000)
    out = bytearray(total_samples * 2)
    for i in range(total_samples):
        env = math.sin(math.pi * i / max(1, total_samples - 1))
        val = int(1800 * env * math.sin(2.0 * math.pi * freq_hz * i / sample_rate))
        struct.pack_into("<h", out, i * 2, val)
    return bytes(out)


class GeminiV2LiveSession:
    """Envuelve AsyncSession de google-genai BidiGenerateContent v1beta."""

    def __init__(self, sdk_session: Any, model_used: str) -> None:
        self._session = sdk_session
        self._model_used = model_used
        self._closed = False
        self._first_audio_seen = False

    @property
    def model_used(self) -> str:
        return self._model_used

    async def send_audio(self, pcm_16k_bytes: bytes) -> None:
        if self._closed or not pcm_16k_bytes:
            return
        from google.genai import types

        await self._session.send_realtime_input(
            audio=types.Blob(data=pcm_16k_bytes, mime_type="audio/pcm;rate=16000")
        )

    async def send_text(self, text: str) -> None:
        clean = " ".join(text.split())
        if self._closed or not clean:
            return
        await self._session.send_realtime_input(text=clean)

    async def send_activity_start(self) -> None:
        if self._closed:
            return
        from google.genai import types

        await self._session.send_realtime_input(activity_start=types.ActivityStart())

    async def send_activity_end(self) -> None:
        if self._closed:
            return
        from google.genai import types

        await self._session.send_realtime_input(activity_end=types.ActivityEnd())

    async def send_audio_stream_end(self) -> None:
        if self._closed:
            return
        await self._session.send_realtime_input(audio_stream_end=True)

    async def interrupt(self) -> None:
        # En BidiGenerateContent con VAD automático, Gemini Live detecta la
        # interrupción de forma nativa al recibir voz del usuario en el stream PCM.
        # No se inyecta texto artificial para evitar contaminar el contexto oral.
        if self._closed:
            return
        self._first_audio_seen = False

    async def update_context(self, system_instruction: str) -> bool:
        """Actualiza system_instruction en caliente sobre BidiGenerateContent."""
        if self._closed or not system_instruction.strip():
            return False
        send_ctx = getattr(self._session, "send_context_update", None)
        if not callable(send_ctx):
            return False
        try:
            await send_ctx(system_instruction=system_instruction)
            return True
        except Exception as exc:
            logger.warning(
                "No fue posible actualizar contexto Live en caliente | model=%s | error=%s",
                self._model_used,
                type(exc).__name__,
            )
            return False

    async def receive_events(self) -> AsyncIterator[LiveServerEvent]:
        while not self._closed:
            had_message = False
            async for response in self._session.receive():
                had_message = True
                if self._closed:
                    return
                usage = _extract_usage_dict(getattr(response, "usage_metadata", None))
                if usage is not None:
                    yield LiveServerEvent(type="usage", usage=usage, model_used=self._model_used)

                if getattr(response, "go_away", None) is not None:
                    yield LiveServerEvent(
                        type="error",
                        error_code="PROVIDER_GO_AWAY",
                        error_message="El proveedor Gemini Live cerrará la conexión próximamente.",
                        model_used=self._model_used,
                    )

                sc = getattr(response, "server_content", None)
                if sc is None:
                    continue

                if getattr(sc, "interrupted", False):
                    self._first_audio_seen = False
                    yield LiveServerEvent(type="interrupted", model_used=self._model_used)

                interim_in = getattr(sc, "interim_input_transcription", None)
                if interim_in and getattr(interim_in, "text", None):
                    yield LiveServerEvent(
                        type="input_transcript",
                        text=interim_in.text,
                        is_final=False,
                        transcript_mode="revision",
                        model_used=self._model_used,
                    )

                final_in = getattr(sc, "input_transcription", None)
                if final_in and (
                    getattr(final_in, "text", None) or bool(getattr(final_in, "finished", False))
                ):
                    finished_flag = getattr(final_in, "finished", None)
                    is_final_in = bool(finished_flag) if finished_flag is not None else False
                    yield LiveServerEvent(
                        type="input_transcript",
                        text=getattr(final_in, "text", None) or "",
                        is_final=is_final_in,
                        transcript_mode="final" if is_final_in else "delta",
                        model_used=self._model_used,
                    )

                out_tr = getattr(sc, "output_transcription", None)
                if out_tr and getattr(out_tr, "text", None):
                    finished_out = getattr(out_tr, "finished", None)
                    is_final_out = bool(finished_out) or bool(getattr(sc, "turn_complete", False))
                    yield LiveServerEvent(
                        type="output_transcript",
                        text=out_tr.text,
                        is_final=is_final_out,
                        transcript_mode="delta",
                        model_used=self._model_used,
                    )

                model_turn = getattr(sc, "model_turn", None)
                if model_turn and getattr(model_turn, "parts", None):
                    for part in model_turn.parts:
                        inline_data = getattr(part, "inline_data", None)
                        raw_audio = getattr(inline_data, "data", None) if inline_data else None
                        if isinstance(raw_audio, (bytes, bytearray)):
                            chunk = bytes(raw_audio)
                            if not self._first_audio_seen and _is_empty_leading_pcm(chunk):
                                continue
                            self._first_audio_seen = True
                            yield LiveServerEvent(
                                type="audio",
                                audio_bytes=chunk,
                                sample_rate=24000,
                                model_used=self._model_used,
                            )

                if getattr(sc, "generation_complete", False):
                    yield LiveServerEvent(type="generation_complete", model_used=self._model_used)

                if getattr(sc, "turn_complete", False):
                    self._first_audio_seen = False
                    yield LiveServerEvent(type="turn_complete", model_used=self._model_used)
                else:
                    interaction_status = getattr(sc, "interaction_status", None)
                    is_idle = str(interaction_status).upper().endswith("IDLE") if interaction_status else False
                    if is_idle:
                        self._first_audio_seen = False
                        yield LiveServerEvent(type="provider_idle", model_used=self._model_used)

            if not had_message:
                return

    async def close(self) -> None:
        self._closed = True
        close_fn = getattr(self._session, "close", None)
        if callable(close_fn):
            try:
                await close_fn()
            except Exception:
                pass


class GeminiV2LiveGatewayAdapter:
    """Adaptador independiente hacia Gemini Live API (v1beta BidiGenerateContent)."""

    def __init__(
        self,
        api_key: str,
        client_factory: Callable[[], Any] | None = None,
    ) -> None:
        self._api_key = api_key
        self._client_factory = client_factory

    def _build_client(self) -> Any:
        if self._client_factory is not None:
            return self._client_factory()
        clean_key = self._api_key.strip()
        if not clean_key:
            raise AiProviderNotConfiguredError(
                message="GEMINI_API_KEY no está configurada para AURA Live.",
                context={"surface": "gemini_live"},
            )
        from google import genai

        return genai.Client(api_key=clean_key, http_options={"api_version": "v1beta"})

    @staticmethod
    def build_live_connect_config(config: AuraV2LiveConnectConfig) -> Any:
        """Construye LiveConnectConfig compatible con gemini-live-1 sobre v1beta."""
        from google.genai import types

        thinking = (config.thinking_level or "MINIMAL").strip().upper()
        if thinking not in {"MINIMAL", "LOW", "MEDIUM", "HIGH"}:
            thinking = "MINIMAL"

        silence_ms = max(500, min(5000, int(getattr(config, "silence_duration_ms", 1800) or 1800)))
        return types.LiveConnectConfig(
            response_modalities=[types.Modality.AUDIO],
            input_audio_transcription=types.AudioTranscriptionConfig(),
            output_audio_transcription=types.AudioTranscriptionConfig(),
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(
                        voice_name=config.voice.strip() or "Fola"
                    )
                )
            ),
            thinking_config=types.ThinkingConfig(thinking_level=thinking),
            realtime_input_config=types.RealtimeInputConfig(
                automatic_activity_detection=types.AutomaticActivityDetection(
                    disabled=False,
                    end_of_speech_sensitivity=types.EndSensitivity.END_SENSITIVITY_LOW,
                    silence_duration_ms=silence_ms,
                    prefix_padding_ms=300,
                )
            ),
            system_instruction=config.system_instruction,
        )

    @asynccontextmanager
    async def connect(
        self,
        config: AuraV2LiveConnectConfig,
    ) -> AsyncIterator[AuraV2LiveSessionPort]:
        client = self._build_client()
        live_config = self.build_live_connect_config(config)
        candidates = [
            config.model.strip(),
            *[m.strip() for m in config.fallback_models if m.strip() and m.strip() != config.model.strip()],
        ]
        last_exc: Exception | None = None
        for model_name in candidates:
            try:
                async with client.aio.live.connect(model=model_name, config=live_config) as sdk_session:
                    logger.info(
                        "Conexión Gemini Live establecida | model=%s | voice=%s | lang=%s",
                        model_name,
                        config.voice,
                        config.language,
                    )
                    yield GeminiV2LiveSession(sdk_session, model_used=model_name)
                    return
            except Exception as exc:
                last_exc = exc
                logger.warning(
                    "Fallo al conectar modelo Gemini Live | model=%s | detail=%s",
                    model_name,
                    exc,
                )
        raise AiProviderUnavailableError(
            message="No fue posible establecer conexión con Gemini Live.",
            context={"attempted_models": candidates, "reason": str(last_exc)},
        ) from last_exc


_INTERNAL_KICKOFF_PREFIXES = (
    "Inicia saludando brevemente",
    "Presenta la etapa ",
    "Acompaña brevemente",
    "Resume brevemente",
    "Pregunta con calidez",
    "Agradece brevemente",
    "Presenta de forma",
    "Indica brevemente",
)


class MockV2LiveSession:
    """Sesión mock bidireccional offline con streaming progresivo y soporte de barge-in."""

    def __init__(self, model_used: str = "mock-gemini-live-1") -> None:
        self._model_used = model_used
        self._queue: asyncio.Queue[LiveServerEvent | None] = asyncio.Queue()
        self._closed = False
        self._speaking_task: asyncio.Task[None] | None = None
        self._voice_frames_seen = 0
        self._turn_counter = 0
        self.context_updates: list[str] = []
        self.last_system_instruction: str = ""

    @property
    def model_used(self) -> str:
        return self._model_used

    async def send_audio(self, pcm_16k_bytes: bytes) -> None:
        if self._closed or not pcm_16k_bytes:
            return
        rms = _pcm_rms(pcm_16k_bytes)
        if rms >= 0.015:
            if self._speaking_task and not self._speaking_task.done():
                await self.interrupt()
            self._voice_frames_seen += 1
            if self._voice_frames_seen == 3:
                await self._queue.put(
                    LiveServerEvent(
                        type="input_transcript",
                        text="Explicación oral del estudiante...",
                        is_final=False,
                        model_used=self._model_used,
                    )
                )
        elif self._voice_frames_seen >= 3:
            self._voice_frames_seen = 0
            await self._trigger_mock_reply(
                user_text="Presenté el alcance y los resultados principales del proyecto."
            )

    async def send_text(self, text: str) -> None:
        clean = " ".join(text.split())
        if self._closed or not clean:
            return
        if self._speaking_task and not self._speaking_task.done():
            await self.interrupt()
        is_internal_kickoff = clean.startswith(_INTERNAL_KICKOFF_PREFIXES)
        await self._trigger_mock_reply(
            user_text=clean,
            emit_input_transcript=not is_internal_kickoff,
        )

    async def update_context(self, system_instruction: str) -> bool:
        if self._closed or not system_instruction.strip():
            return False
        self.last_system_instruction = system_instruction
        self.context_updates.append(system_instruction)
        return True

    async def send_activity_start(self) -> None:
        if self._speaking_task and not self._speaking_task.done():
            await self.interrupt()

    async def send_activity_end(self) -> None:
        if self._voice_frames_seen > 0 and not self._closed:
            self._voice_frames_seen = 0
            await self._trigger_mock_reply(
                user_text="Intervención de prueba en laboratorio AURA Live."
            )

    async def send_audio_stream_end(self) -> None:
        await self.send_activity_end()

    async def interrupt(self) -> None:
        if self._speaking_task and not self._speaking_task.done():
            self._speaking_task.cancel()
            try:
                await self._speaking_task
            except asyncio.CancelledError:
                pass
            await self._queue.put(LiveServerEvent(type="interrupted", model_used=self._model_used))

    async def _trigger_mock_reply(
        self,
        *,
        user_text: str,
        emit_input_transcript: bool = True,
    ) -> None:
        self._turn_counter += 1
        if emit_input_transcript:
            await self._queue.put(
                LiveServerEvent(
                    type="input_transcript",
                    text=user_text,
                    is_final=True,
                    transcript_mode="final",
                    model_used=self._model_used,
                )
            )
        replies = (
            "¡Qué bien! Cuéntame un poco más sobre cómo validaron esa parte en la práctica.",
            "Entiendo perfectamente. ¿Qué criterio técnico pesó más en esa decisión que tomaron?",
            "Muy claro. Y frente a las limitaciones que encontraron, ¿qué ajustarían hoy?",
        )
        reply_text = replies[(self._turn_counter - 1) % len(replies)]

        async def _stream_reply() -> None:
            try:
                await self._queue.put(
                    LiveServerEvent(
                        type="output_transcript",
                        text=reply_text,
                        is_final=False,
                        transcript_mode="delta",
                        model_used=self._model_used,
                    )
                )
                pcm_chunk = _synthesize_tone_pcm_24k(duration_ms=160, freq_hz=392.0)
                for _ in range(4):
                    if self._closed:
                        return
                    await self._queue.put(
                        LiveServerEvent(
                            type="audio",
                            audio_bytes=pcm_chunk,
                            sample_rate=24000,
                            model_used=self._model_used,
                        )
                    )
                    await asyncio.sleep(0.06)
                await self._queue.put(
                    LiveServerEvent(
                        type="usage",
                        usage={
                            "prompt_tokens": 120 * self._turn_counter,
                            "response_tokens": 48 * self._turn_counter,
                            "total_tokens": 168 * self._turn_counter,
                            "cached_tokens": 0,
                            "thoughts_tokens": 0,
                        },
                        model_used=self._model_used,
                    )
                )
                await self._queue.put(
                    LiveServerEvent(type="turn_complete", model_used=self._model_used)
                )
            except asyncio.CancelledError:
                raise

        self._speaking_task = asyncio.create_task(_stream_reply())

    async def receive_events(self) -> AsyncIterator[LiveServerEvent]:
        while not self._closed:
            evt = await self._queue.get()
            if evt is None:
                return
            yield evt

    async def close(self) -> None:
        self._closed = True
        if self._speaking_task and not self._speaking_task.done():
            self._speaking_task.cancel()
        await self._queue.put(None)


class MockV2LiveGatewayAdapter(AuraV2LiveGatewayPort):
    """Gateway mock offline para pruebas del laboratorio /v2/live-lab sin costos."""

    @asynccontextmanager
    async def connect(
        self,
        config: AuraV2LiveConnectConfig,
    ) -> AsyncIterator[AuraV2LiveSessionPort]:
        session = MockV2LiveSession(model_used=f"mock:{config.model}")
        try:
            yield session
        finally:
            await session.close()
