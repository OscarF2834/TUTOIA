"""Puertos de dominio para el laboratorio experimental bidireccional AURA Live (Fase 5.5C)."""
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from typing import Literal, Protocol

LiveEventType = Literal[
    "ready",
    "audio",
    "input_transcript",
    "output_transcript",
    "interrupted",
    "turn_complete",
    "usage",
    "error",
    "closed",
]


@dataclass(frozen=True)
class AuraV2LiveConnectConfig:
    """Configuración agnóstica para abrir una sesión bidireccional en vivo."""

    model: str
    fallback_models: tuple[str, ...] = ()
    voice: str = "Fola"
    language: str = "es-CO"
    thinking_level: str = "MINIMAL"
    system_instruction: str = ""
    max_duration_seconds: int = 300
    kickoff_prompt: str | None = None
    context_prep_ms: int | None = None
    academic_session_id: str | None = None


@dataclass(frozen=True)
class LiveServerEvent:
    """Evento normalizado emitido por el proveedor Live hacia el puente WebSocket."""

    type: LiveEventType
    audio_bytes: bytes | None = None
    sample_rate: int = 24000
    text: str | None = None
    is_final: bool = False
    usage: dict[str, int] | None = None
    model_used: str | None = None
    error_code: str | None = None
    error_message: str | None = None


@dataclass
class AuraV2LiveSessionMetrics:
    """Métricas operativas de latencia, interrupciones y consumo en una sesión Live."""

    model_used: str = ""
    voice_used: str = ""
    academic_session_id: str | None = None
    context_prep_ms: int | None = None
    connection_ms: int | None = None
    first_audio_received_ms: int | None = None
    first_audio_played_ms: int | None = None
    turns_completed: int = 0
    interruptions_count: int = 0
    usage: dict[str, int] = field(
        default_factory=lambda: {
            "prompt_tokens": 0,
            "response_tokens": 0,
            "total_tokens": 0,
            "cached_tokens": 0,
            "thoughts_tokens": 0,
        }
    )

    def to_dict(self) -> dict[str, object]:
        """Retorna snapshot serializable para telemetría en vivo."""
        return {
            "model_used": self.model_used,
            "voice_used": self.voice_used,
            "academic_session_id": self.academic_session_id,
            "context_prep_ms": self.context_prep_ms,
            "connection_ms": self.connection_ms,
            "first_audio_received_ms": self.first_audio_received_ms,
            "first_audio_played_ms": self.first_audio_played_ms,
            "turns_completed": self.turns_completed,
            "interruptions_count": self.interruptions_count,
            "usage": dict(self.usage),
        }


class AuraV2LiveSessionPort(Protocol):
    """Sesión WebSocket bidireccional activa con el proveedor Live."""

    @property
    def model_used(self) -> str:
        """Identificador del modelo realmente conectado."""

    async def send_audio(self, pcm_16k_bytes: bytes) -> None:
        """Envía audio PCM 16 kHz 16-bit LE mono al proveedor."""

    async def send_text(self, text: str) -> None:
        """Envía un mensaje de texto puntual al turno actual."""

    async def send_activity_start(self) -> None:
        """Notifica inicio explícito de intervención vocal."""

    async def send_activity_end(self) -> None:
        """Notifica fin explícito de intervención vocal."""

    async def send_audio_stream_end(self) -> None:
        """Cierra el flujo continuo de entrada actual."""

    async def interrupt(self) -> None:
        """Señaliza interrupción (barge-in) del usuario."""

    def receive_events(self) -> AsyncIterator[LiveServerEvent]:
        """Itera los eventos normalizados emitidos por el proveedor."""

    async def close(self) -> None:
        """Cierra la sesión y libera recursos de red."""


class AuraV2LiveGatewayPort(Protocol):
    """Fábrica de sesiones bidireccionales hacia el proveedor Live."""

    def connect(
        self,
        config: AuraV2LiveConnectConfig,
    ) -> AbstractAsyncContextManager[AuraV2LiveSessionPort]:
        """Abre una conexión WebSocket bidireccional como context manager asíncrono."""
