"""Caso de uso: síntesis TTS V2 autorizada por session_id leyendo textos desde BD."""
import asyncio
from collections.abc import Callable
import logging
import time
from uuid import UUID

from app.application.dto.aura_v2_dtos import SynthesizeV2SpeechResult
from app.application.use_cases.synthesize_v2_speech import (
    MAX_SYNTHESIZED_AUDIO_BYTES,
    _attach_browser_fallback_hint,
)
from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.exceptions.aura_v2_exceptions import InvalidV2ScriptParamsError
from app.domain.exceptions.defense_exceptions import (
    DefenseSessionNotCompletedError,
    DefenseSessionNotFoundError,
    InvalidDefenseStateTransitionError,
)
from app.domain.exceptions.fdc_exceptions import AiProviderUnavailableError
from app.domain.ports.aura_v2_ports import V2RateLimiterPort
from app.domain.ports.defense_ai_ports import SpeechTtsPort
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort
from app.domain.services.v2_speech_normalizer import normalize_v2_speech_text

V2_EXPERIENCE_VERSION = "v2"
MAX_SESSION_SPEECH_CHARS = 900
logger = logging.getLogger("tutoia.v2.speech")


class SynthesizeV2SessionSpeechUseCase:
    """Sintetiza únicamente textos autorizados y persistidos en BD para una sesión V2."""

    def __init__(
        self,
        defense_repo: DefenseSessionRepositoryPort,
        tts_port: SpeechTtsPort,
        rate_limiter: V2RateLimiterPort,
        text_normalizer: Callable[[str], str] = normalize_v2_speech_text,
        max_audio_bytes: int = MAX_SYNTHESIZED_AUDIO_BYTES,
    ) -> None:
        self._defense_repo = defense_repo
        self._tts_port = tts_port
        self._rate_limiter = rate_limiter
        self._normalizer = text_normalizer
        self._max_audio_bytes = max_audio_bytes

    def _load_v2_session(self, session_id: UUID):
        session = self._defense_repo.get_session(session_id)
        if session is None or session.experience_version != V2_EXPERIENCE_VERSION:
            raise DefenseSessionNotFoundError(
                message=f"No existe la sesión de sustentación V2 '{session_id}'.",
                context={"session_id": str(session_id)},
            )
        return session

    async def _synthesize_authorized_text_async(
        self,
        raw_text: str,
        script_tag: str,
        session_id: UUID,
        started: float,
    ) -> SynthesizeV2SpeechResult:
        spoken_text = self._normalizer(raw_text).strip()
        if not spoken_text or len(spoken_text) > MAX_SESSION_SPEECH_CHARS:
            raise InvalidV2ScriptParamsError(
                message="El texto autorizado normalizado excede el límite permitido para síntesis de voz.",
                context={
                    "session_id": str(session_id),
                    "script_id": script_tag,
                    "max_normalized_chars": MAX_SESSION_SPEECH_CHARS,
                    "actual_chars": len(spoken_text),
                },
            )
        try:
            tts_async = getattr(self._tts_port, "synthesize_async", None)
            if callable(tts_async):
                synthesized = await tts_async(spoken_text)
            else:
                synthesized = await asyncio.to_thread(self._tts_port.synthesize, spoken_text)
        except AiProviderUnavailableError as exc:
            raise _attach_browser_fallback_hint(exc) from exc

        audio_size = len(synthesized.audio_bytes)
        if audio_size == 0 or audio_size > self._max_audio_bytes:
            raise AiProviderUnavailableError(
                message="El proveedor de voz devolvió un tamaño de audio fuera del rango seguro.",
                context={
                    "script_id": script_tag,
                    "audio_bytes": audio_size,
                    "client_fallback": "browser_speech_synthesis",
                },
            )

        latency_ms = max(0, int((time.perf_counter() - started) * 1000))
        logger.info(
            "Voz V2 sintetizada | session_id=%s | script_id=%s | voice_provider=%s | fallback_reason=%s | latency_ms=%d",
            session_id,
            script_tag,
            synthesized.model_used,
            synthesized.fallback_reason or "none",
            latency_ms,
        )
        return SynthesizeV2SpeechResult(
            script_id=script_tag,
            audio_bytes=synthesized.audio_bytes,
            mime_type=synthesized.mime_type,
            model_used=synthesized.model_used,
            fallback_reason=synthesized.fallback_reason,
            latency_ms=latency_ms,
        )

    async def execute_async(
        self,
        session_id: UUID,
        client_key: str,
    ) -> SynthesizeV2SpeechResult:
        """Valida cuota y propiedad V2, lee la pregunta activa desde BD y sintetiza audio."""
        started = time.perf_counter()
        self._rate_limiter.check_and_record(client_key)
        session = self._load_v2_session(session_id)
        if (
            session.state in (DefenseStateStatus.PREPARING, DefenseStateStatus.COMPLETED)
            or not session.planned_questions
        ):
            raise InvalidDefenseStateTransitionError(
                message="La sesión V2 no se encuentra en un estado válido para sintetizar la pregunta activa.",
                context={"session_id": str(session_id), "state": session.state.value},
            )
        turns = self._defense_repo.list_turns(session_id)
        raw_text = session.active_prompt_text(turns)
        return await self._synthesize_authorized_text_async(
            raw_text=raw_text,
            script_tag=f"SESSION_Q{session.current_question_index + 1}",
            session_id=session_id,
            started=started,
        )

    async def execute_closing_async(
        self,
        session_id: UUID,
        client_key: str,
    ) -> SynthesizeV2SpeechResult:
        """Sintetiza exclusivamente el mensaje de cierre persistido de una sesión V2 finalizada."""
        started = time.perf_counter()
        self._rate_limiter.check_and_record(client_key)
        session = self._load_v2_session(session_id)
        if (
            session.state != DefenseStateStatus.COMPLETED
            or session.final_summary is None
            or not session.final_summary.closing_message.strip()
        ):
            raise DefenseSessionNotCompletedError(
                message="La sesión V2 aún no tiene un mensaje de cierre finalizado para locutar.",
                context={"session_id": str(session_id), "state": session.state.value},
            )
        return await self._synthesize_authorized_text_async(
            raw_text=session.final_summary.closing_message,
            script_tag="SESSION_CLOSING",
            session_id=session_id,
            started=started,
        )
