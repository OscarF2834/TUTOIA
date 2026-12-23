"""Caso de uso: síntesis de voz restringida a guiones autorizados en TutoIA V2."""
import asyncio
from collections.abc import Callable
import logging
import time

from app.application.dto.aura_v2_dtos import (
    SynthesizeV2SpeechCommand,
    SynthesizeV2SpeechResult,
)
from app.domain.exceptions.aura_v2_exceptions import InvalidV2ScriptParamsError
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.ports.aura_v2_ports import V2RateLimiterPort
from app.domain.ports.defense_ai_ports import SpeechTtsPort, SynthesizedAudio
from app.domain.services.speech_normalizer import normalize_speech_text
from app.domain.strategies.aura_v2_script_policy import (
    V2ScriptId,
    render_authorized_v2_script,
)

MAX_NORMALIZED_SPEECH_CHARS = 460
MAX_SYNTHESIZED_AUDIO_BYTES = 2 * 1024 * 1024
logger = logging.getLogger("tutoia.v2.speech")


def _attach_browser_fallback_hint(exc: AiProviderUnavailableError) -> AiProviderUnavailableError:
    """Garantiza que fallos de voz V2 indiquen Web Speech API como respaldo de prioridad 2."""
    enriched_ctx = dict(exc.context)
    enriched_ctx.setdefault("client_fallback", "browser_speech_synthesis")
    exc.context = enriched_ctx
    return exc


class SynthesizeV2SpeechUseCase:
    """Valida cuota, resuelve guion autorizado V2 y sintetiza voz sin retener buffers."""

    def __init__(
        self,
        tts_port: SpeechTtsPort,
        rate_limiter: V2RateLimiterPort,
        text_normalizer: Callable[[str], str] = normalize_speech_text,
        max_audio_bytes: int = MAX_SYNTHESIZED_AUDIO_BYTES,
    ) -> None:
        self._tts_port = tts_port
        self._rate_limiter = rate_limiter
        self._normalizer = text_normalizer
        self._max_audio_bytes = max_audio_bytes

    def execute(self, cmd: SynthesizeV2SpeechCommand) -> SynthesizeV2SpeechResult:
        """Ejecución síncrona para consumidores directos y pruebas unitarias."""
        started = time.perf_counter()
        script_id, spoken_text = self._validate_and_prepare(cmd)
        try:
            synthesized = self._tts_port.synthesize(spoken_text)
        except AiProviderUnavailableError as exc:
            raise _attach_browser_fallback_hint(exc) from exc
        return self._build_result(script_id, synthesized, started)

    async def execute_async(self, cmd: SynthesizeV2SpeechCommand) -> SynthesizeV2SpeechResult:
        """Ejecución asíncrona cooperativa que propaga cancelación real al proveedor."""
        started = time.perf_counter()
        script_id, spoken_text = self._validate_and_prepare(cmd)
        try:
            tts_async = getattr(self._tts_port, "synthesize_async", None)
            if callable(tts_async):
                synthesized = await tts_async(spoken_text)
            else:
                synthesized = await asyncio.to_thread(self._tts_port.synthesize, spoken_text)
        except AiProviderUnavailableError as exc:
            raise _attach_browser_fallback_hint(exc) from exc
        return self._build_result(script_id, synthesized, started)

    def _validate_and_prepare(self, cmd: SynthesizeV2SpeechCommand) -> tuple[V2ScriptId, str]:
        self._rate_limiter.check_and_record(cmd.client_key)
        script_id, raw_text = render_authorized_v2_script(cmd.script_id, cmd.params)
        spoken_text = self._normalizer(raw_text)
        if not spoken_text or len(spoken_text) > MAX_NORMALIZED_SPEECH_CHARS:
            raise InvalidV2ScriptParamsError(
                message="El enunciado normalizado para síntesis excede los límites permitidos.",
                context={
                    "script_id": script_id.value,
                    "max_normalized_chars": MAX_NORMALIZED_SPEECH_CHARS,
                },
            )
        return script_id, spoken_text

    def _build_result(
        self,
        script_id: V2ScriptId,
        synthesized: SynthesizedAudio,
        started: float,
    ) -> SynthesizeV2SpeechResult:
        audio_size = len(synthesized.audio_bytes)
        if audio_size == 0 or audio_size > self._max_audio_bytes:
            raise AiProviderUnavailableError(
                message="El proveedor de voz devolvió un tamaño de audio fuera del rango seguro.",
                context={
                    "script_id": script_id.value,
                    "audio_bytes": audio_size,
                    "client_fallback": "browser_speech_synthesis",
                },
            )
        latency_ms = max(0, int((time.perf_counter() - started) * 1000))
        logger.info(
            "Voz V2 sintetizada | script_id=%s | voice_provider=%s | fallback_reason=%s | latency_ms=%d",
            script_id.value,
            synthesized.model_used,
            synthesized.fallback_reason or "none",
            latency_ms,
        )
        return SynthesizeV2SpeechResult(
            script_id=script_id.value,
            audio_bytes=synthesized.audio_bytes,
            mime_type=synthesized.mime_type,
            model_used=synthesized.model_used,
            fallback_reason=synthesized.fallback_reason,
            latency_ms=latency_ms,
        )
