"""Transcripción de una respuesta oral V2 sin evaluar ni registrar un turno."""
from dataclasses import dataclass
from typing import BinaryIO
from uuid import UUID

from app.domain.entities.defense_enums import DefenseStateStatus
from app.domain.exceptions.defense_exceptions import (
    AudioTooLargeError,
    DefenseSessionNotFoundError,
    EmptyAudioError,
    InvalidDefenseStateTransitionError,
    UnintelligibleAudioError,
    UnsupportedAudioFormatError,
)
from app.domain.exceptions.fdc_exceptions import (
    AiProviderNotConfiguredError,
    AiProviderUnavailableError,
)
from app.domain.ports.aura_v2_ports import V2RateLimiterPort
from app.domain.ports.defense_ai_ports import SpeechSttPort
from app.domain.ports.defense_repository_port import DefenseSessionRepositoryPort


@dataclass(frozen=True)
class V2AnswerTranscript:
    session_id: UUID
    question_index: int
    is_follow_up: bool
    transcript: str


def _audio_format(content_type: str, audio: bytes) -> tuple[str, str]:
    """Comprueba la cabecera del contenedor sin confiar en la extensión enviada."""
    mime = content_type.partition(";")[0].strip().lower()
    if mime == "audio/webm" and audio.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in audio[:128]:
        return mime, "respuesta.webm"
    if mime == "audio/ogg" and audio.startswith(b"OggS"):
        return mime, "respuesta.ogg"
    if mime in ("audio/wav", "audio/x-wav") and audio.startswith(b"RIFF") and audio[8:12] == b"WAVE":
        return "audio/wav", "respuesta.wav"
    raise UnsupportedAudioFormatError("La grabación debe estar en formato WebM, Ogg o WAV.")


class TranscribeV2AnswerUseCase:
    def __init__(
        self,
        defense_repo: DefenseSessionRepositoryPort,
        stt_port: SpeechSttPort,
        rate_limiter: V2RateLimiterPort,
        max_audio_bytes: int,
    ) -> None:
        self._repo = defense_repo
        self._stt = stt_port
        self._limiter = rate_limiter
        self._max_bytes = max_audio_bytes

    def execute(
        self, *, session_id: UUID, question_index: int, is_follow_up: bool,
        stream: BinaryIO, content_type: str, client_key: str,
    ) -> V2AnswerTranscript:
        session = self._repo.get_session(session_id)
        if session is None or session.experience_version != "v2":
            raise DefenseSessionNotFoundError("No se encontró la sesión de sustentación.")
        # En 5.3B la reproducción y la escucha son locales. La BD conserva AURA_SPEAKING.
        if (
            session.state not in (DefenseStateStatus.AURA_SPEAKING, DefenseStateStatus.LISTENING_STUDENT)
            or question_index != session.current_question_index
            or not 0 <= question_index < len(session.planned_questions)
            or session.is_current_prompt_follow_up(self._repo.list_turns(session_id)) != is_follow_up
        ):
            raise InvalidDefenseStateTransitionError("La grabación no corresponde a la pregunta activa.")

        audio = stream.read(self._max_bytes + 1)
        if not audio:
            raise EmptyAudioError()
        if len(audio) > self._max_bytes:
            raise AudioTooLargeError("La grabación supera el tamaño permitido.")
        mime, filename = _audio_format(content_type, audio)
        self._limiter.check_and_record(f"stt:{client_key}")
        try:
            result = self._stt.transcribe(
                audio_bytes=audio,
                mime_type=mime,
                filename=filename,
                custom_vocabulary=list(session.custom_vocabulary),
            )
        except AiProviderNotConfiguredError:
            raise AiProviderNotConfiguredError("La transcripción aún no está configurada.") from None
        except AiProviderUnavailableError:
            raise AiProviderUnavailableError("La transcripción no está disponible en este momento.") from None
        transcript = result.transcript.strip()
        if not transcript:
            raise UnintelligibleAudioError()
        return V2AnswerTranscript(session_id, question_index, is_follow_up, transcript)
