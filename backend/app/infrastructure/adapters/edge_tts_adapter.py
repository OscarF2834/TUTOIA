"""Adaptador TTS neuronal colombiano con edge-tts, cancelación limpia y respaldo."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import inspect
import logging
from typing import Any

from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError, FdcDomainError
from app.domain.ports.defense_ai_ports import SpeechTtsPort, SynthesizedAudio

logger = logging.getLogger(__name__)


def _build_edge_communicate(
    edge_tts_module: Any,
    text: str,
    voice: str,
    rate: str,
    pitch: str,
    connect_timeout: int | None,
    receive_timeout: int | None,
) -> Any:
    """Instancia edge_tts.Communicate inyectando timeouts de socket cuando son compatibles."""
    communicate_cls = edge_tts_module.Communicate
    kwargs: dict[str, Any] = {
        "text": text,
        "voice": voice,
        "rate": rate,
        "pitch": pitch,
    }
    if connect_timeout is not None or receive_timeout is not None:
        try:
            params = inspect.signature(communicate_cls.__init__).parameters
        except (TypeError, ValueError):
            params = {}
        if connect_timeout is not None and "connect_timeout" in params:
            kwargs["connect_timeout"] = int(connect_timeout)
        if receive_timeout is not None and "receive_timeout" in params:
            kwargs["receive_timeout"] = int(receive_timeout)
    return communicate_cls(**kwargs)


class EdgeTtsAdapter:
    """Implementa SpeechTtsPort usando Microsoft Edge TTS neuronal (sin API key)."""

    def __init__(
        self,
        voice: str = "es-CO-SalomeNeural",
        rate: str = "-6%",
        pitch: str = "-3Hz",
        connect_timeout: int | None = None,
        receive_timeout: int | None = None,
        max_audio_bytes: int | None = None,
    ) -> None:
        self._voice = voice.strip() or "es-CO-SalomeNeural"
        self._rate = rate.strip() or "+0%"
        self._pitch = pitch.strip() or "+0Hz"
        self._connect_timeout = connect_timeout
        self._receive_timeout = receive_timeout
        self._max_audio_bytes = max_audio_bytes

    def synthesize(self, text: str) -> SynthesizedAudio:
        """Sintetiza texto en español colombiano a audio MP3 (interfaz síncrona)."""
        return self._run_async(self.synthesize_async(text))

    async def synthesize_async(self, text: str) -> SynthesizedAudio:
        """Sintetiza texto de forma asíncrona permitiendo cancelación cooperativa inmediata."""
        clean_text = text.strip()
        if not clean_text:
            raise AiProviderUnavailableError(
                message="El texto para síntesis TTS está vacío.",
                context={"voice": self._voice},
            )
        try:
            audio_bytes = await self._synthesize_async(clean_text)
        except asyncio.CancelledError:
            raise
        except FdcDomainError:
            raise
        except Exception as exc:
            logger.warning(
                "EdgeTtsAdapter falló | voice=%s | error_type=%s | detail=%s",
                self._voice,
                type(exc).__name__,
                exc,
            )
            raise AiProviderUnavailableError(
                message="Error al sintetizar voz con Edge TTS.",
                context={
                    "voice": self._voice,
                    "error_type": type(exc).__name__,
                    "reason": str(exc),
                },
            ) from exc

        if not audio_bytes:
            logger.warning("EdgeTtsAdapter devolvió audio vacío | voice=%s", self._voice)
            raise AiProviderUnavailableError(
                message="Edge TTS devolvió una respuesta de audio vacía.",
                context={"voice": self._voice},
            )
        return SynthesizedAudio(
            audio_bytes=audio_bytes,
            mime_type="audio/mpeg",
            model_used=f"edge-tts:{self._voice}",
        )

    async def _synthesize_async(self, text: str) -> bytes:
        import edge_tts

        communicate = _build_edge_communicate(
            edge_tts_module=edge_tts,
            text=text,
            voice=self._voice,
            rate=self._rate,
            pitch=self._pitch,
            connect_timeout=self._connect_timeout,
            receive_timeout=self._receive_timeout,
        )
        chunks: list[bytes] = []
        total_bytes = 0
        stream_gen = communicate.stream()
        try:
            async for chunk in stream_gen:
                if chunk.get("type") == "audio" and chunk.get("data"):
                    piece = chunk["data"]
                    total_bytes += len(piece)
                    if self._max_audio_bytes is not None and total_bytes > self._max_audio_bytes:
                        chunks.clear()
                        raise AiProviderUnavailableError(
                            message="El stream de Edge TTS excedió el tamaño máximo de audio permitido.",
                            context={"voice": self._voice, "max_audio_bytes": self._max_audio_bytes},
                        )
                    chunks.append(piece)
            return b"".join(chunks)
        except BaseException:
            chunks.clear()
            raise
        finally:
            aclose = getattr(stream_gen, "aclose", None)
            if callable(aclose):
                await aclose()

    @staticmethod
    def _run_async(coro: Any) -> SynthesizedAudio:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return asyncio.run(coro)
        with ThreadPoolExecutor(max_workers=1) as pool:
            return pool.submit(asyncio.run, coro).result()


def _classify_tts_fallback_reason(exc: Exception) -> str:
    """Clasifica el fallo del TTS primario en un código ASCII breve para cabecera HTTP."""
    detail = f"{exc} {getattr(exc, 'context', '')}".lower()
    if any(m in detail for m in ("timeout", "timed out", "504", "presupuesto", "deadline")):
        return "timeout"
    if any(m in detail for m in ("503", "high demand", "unavailable", "overloaded")):
        return "high_demand"
    if any(m in detail for m in ("429", "quota", "rate limit", "resource_exhausted")):
        return "quota"
    if any(m in detail for m in ("connection", "network", "dns", "ssl", "connect")):
        return "network"
    return "provider_error"


class FallbackTtsAdapter:
    """Decorador que intenta el proveedor TTS primario y cae al secundario si falla."""

    def __init__(
        self,
        primary: SpeechTtsPort,
        secondary: SpeechTtsPort | None = None,
        primary_name: str = "primary",
        secondary_name: str = "secondary",
    ) -> None:
        self._primary = primary
        self._secondary = secondary
        self._primary_name = primary_name
        self._secondary_name = secondary_name

    def synthesize(self, text: str) -> SynthesizedAudio:
        """Ejecuta TTS primario y activa respaldo silencioso si ocurre un fallo."""
        try:
            return self._primary.synthesize(text)
        except Exception as exc:
            return self._handle_primary_failure_sync(text, exc)

    async def synthesize_async(self, text: str) -> SynthesizedAudio:
        """Ejecuta TTS primario asíncrono y cae al secundario preservando cancelación."""
        try:
            primary_async = getattr(self._primary, "synthesize_async", None)
            if callable(primary_async):
                return await primary_async(text)
            return await asyncio.to_thread(self._primary.synthesize, text)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            return await self._handle_primary_failure_async(text, exc)

    def _log_and_check_secondary(self, exc: Exception) -> None:
        logger.warning(
            "TTS primario (%s) falló | error_type=%s | detail=%s",
            self._primary_name,
            type(exc).__name__,
            exc,
        )
        if self._secondary is None:
            if isinstance(exc, FdcDomainError):
                raise exc
            raise AiProviderUnavailableError(
                message=f"Falló el proveedor TTS '{self._primary_name}'.",
                context={"error_type": type(exc).__name__, "reason": str(exc)},
            ) from exc
        logger.info("Activando proveedor TTS de respaldo: %s", self._secondary_name)

    def _handle_primary_failure_sync(self, text: str, exc: Exception) -> SynthesizedAudio:
        self._log_and_check_secondary(exc)
        assert self._secondary is not None
        fallback_audio = self._secondary.synthesize(text)
        return SynthesizedAudio(
            audio_bytes=fallback_audio.audio_bytes,
            mime_type=fallback_audio.mime_type,
            model_used=fallback_audio.model_used,
            fallback_reason=_classify_tts_fallback_reason(exc),
        )

    async def _handle_primary_failure_async(self, text: str, exc: Exception) -> SynthesizedAudio:
        self._log_and_check_secondary(exc)
        assert self._secondary is not None
        secondary_async = getattr(self._secondary, "synthesize_async", None)
        if callable(secondary_async):
            fallback_audio = await secondary_async(text)
        else:
            fallback_audio = await asyncio.to_thread(self._secondary.synthesize, text)
        return SynthesizedAudio(
            audio_bytes=fallback_audio.audio_bytes,
            mime_type=fallback_audio.mime_type,
            model_used=fallback_audio.model_used,
            fallback_reason=_classify_tts_fallback_reason(exc),
        )
