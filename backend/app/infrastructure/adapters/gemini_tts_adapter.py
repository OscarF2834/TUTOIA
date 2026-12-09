"""Adaptador de síntesis de voz neuronal (TTS) usando Google Gemini."""
import base64
from collections.abc import Callable
import io
import logging
import math
import time
from typing import Any
import wave

from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError, FdcDomainError
from app.domain.ports.defense_ai_ports import SynthesizedAudio
from app.infrastructure.adapters.gemini_client_helper import (
    build_gemini_client,
    execute_with_failover,
    extract_status_code,
)

logger = logging.getLogger(__name__)

_AURA_VOCAL_STYLE = (
    "Habla como una profesora universitaria colombiana cercana, cálida, serena y conversacional "
    "durante una sustentación de grado. Mantén un ritmo pausado y natural, con entonación humana "
    "y respiraciones suaves entre frases, sin tono de noticiero, locutor comercial ni rigidez robótica."
)

_LEGACY_TTS_DIRECTION = (
    "Dirección vocal (NO leer estas instrucciones en voz alta): habla como una profesora universitaria "
    "colombiana cercana, serena y conversacional, con pausas naturales y sin tono de noticiero. "
    "Di únicamente el siguiente mensaje:"
)


def _wrap_pcm_to_wav(pcm_bytes: bytes, sample_rate: int = 24000) -> bytes:
    """Envuelve PCM16 mono en contenedor RIFF WAV estándar."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(pcm_bytes)
    return buf.getvalue()


def _decode_audio_payload(raw_data: bytes | str) -> bytes:
    if isinstance(raw_data, bytes):
        return raw_data
    return base64.b64decode(raw_data)


class GeminiTtsAdapter:
    """Implementa SpeechTtsPort sobre gemini-3.8-flash-lite-tts y respaldo 2.5 TTS."""

    def __init__(
        self,
        api_key: str,
        model: str,
        fallback_models: list[str],
        voice: str = "Aoede",
        timeout_seconds: int = 15,
        max_retries: int = 0,
        base_delay_seconds: float = 1.5,
        client_factory: Callable[[], Any] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._api_key = api_key
        self._models = [model.strip(), *[m.strip() for m in fallback_models if m.strip() and m.strip() != model.strip()]]
        self._voice = voice.strip() or "Aoede"
        self._timeout_seconds = timeout_seconds
        self._max_retries = max_retries
        self._base_delay = base_delay_seconds
        self._client_factory = client_factory
        self._clock = clock

    def _client(self, timeout_seconds: int | None = None) -> Any:
        if self._client_factory is not None:
            return self._client_factory()
        effective = timeout_seconds if timeout_seconds is not None else self._timeout_seconds
        return build_gemini_client(
            self._api_key,
            effective,
            self._models[0],
            api_version="v1beta",
        )

    def synthesize(self, text: str) -> SynthesizedAudio:
        """Sintetiza el texto de AURA a audio WAV con presupuesto rápido y failover."""
        clean_text = text.strip()
        deadline = self._clock() + float(self._timeout_seconds)
        primary_model = self._models[0]
        (audio_bytes, mime_type), used_model = execute_with_failover(
            self._models,
            self._max_retries,
            self._base_delay,
            lambda model: self._synthesize_with_model(
                model,
                clean_text,
                deadline,
                is_first_model=(model == primary_model),
            ),
        )
        return SynthesizedAudio(audio_bytes=audio_bytes, mime_type=mime_type, model_used=used_model)

    def _synthesize_with_model(
        self,
        model: str,
        text: str,
        deadline: float,
        is_first_model: bool,
    ) -> tuple[bytes, str]:
        remaining = deadline - self._clock()
        if not is_first_model and remaining <= 0.5:
            raise AiProviderUnavailableError(
                message="Presupuesto de tiempo de Gemini TTS agotado.",
                context={"model": model, "status_code": 504},
            )
        effective_timeout = max(1, math.ceil(remaining))
        client = self._client(effective_timeout)
        try:
            if "2.5" in model:
                return self._call_legacy_tts(client, model, text)
            return self._call_interactions_tts(client, model, text, max(1.0, remaining))
        except FdcDomainError:
            raise
        except Exception as exc:
            status_code = extract_status_code(exc)
            logger.warning(
                "Gemini TTS falló | model=%s | status=%s | error_type=%s | detail=%s",
                model,
                status_code,
                type(exc).__name__,
                exc,
            )
            raise AiProviderUnavailableError(
                message="Error al sintetizar voz con Gemini TTS.",
                context={"reason": str(exc), "model": model, "status_code": status_code},
            ) from exc

    def _call_interactions_tts(
        self,
        client: Any,
        model: str,
        text: str,
        timeout_seconds: float,
    ) -> tuple[bytes, str]:
        interaction = client.interactions.create(
            model=model,
            input=[
                {
                    "type": "text",
                    "text": text,
                    "annotations": [{"type": "speech_metadata", "style": _AURA_VOCAL_STYLE}],
                }
            ],
            generation_config={"speech_config": [{"voice": self._voice, "language": "es-CO"}]},
            response_modalities=["audio"],
            response_format={"type": "audio", "mime_type": "audio/wav"},
            api_version="v1beta",
            timeout=timeout_seconds,
        )
        audio = getattr(interaction, "output_audio", None)
        raw_data = getattr(audio, "data", None)
        if not raw_data:
            raise AiProviderUnavailableError("Gemini TTS no devolvió audio.", context={"model": model})
        audio_bytes = _decode_audio_payload(raw_data)
        mime_type = getattr(audio, "mime_type", None) or "audio/wav"
        if not audio_bytes.startswith(b"RIFF") and mime_type in ("audio/wav", "audio/l16"):
            audio_bytes = _wrap_pcm_to_wav(audio_bytes)
            mime_type = "audio/wav"
        return audio_bytes, mime_type

    def _call_legacy_tts(self, client: Any, model: str, text: str) -> tuple[bytes, str]:
        from google.genai import types

        response = client.models.generate_content(
            model=model,
            contents=f"{_LEGACY_TTS_DIRECTION}\n\n{text}",
            config=types.GenerateContentConfig(
                response_modalities=["AUDIO"],
                speech_config=types.SpeechConfig(
                    voice_config=types.VoiceConfig(
                        prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=self._voice)
                    )
                ),
            ),
        )
        inline = response.candidates[0].content.parts[0].inline_data
        raw_bytes = _decode_audio_payload(inline.data)
        if not raw_bytes.startswith(b"RIFF"):
            raw_bytes = _wrap_pcm_to_wav(raw_bytes)
        return raw_bytes, "audio/wav"
