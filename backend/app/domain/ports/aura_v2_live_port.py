"""Puertos de dominio para el laboratorio experimental bidireccional AURA Live (Fase 5.5C/5.5D)."""
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
import math
from typing import Literal, Protocol

LiveEventType = Literal[
    "ready",
    "audio",
    "input_transcript",
    "output_transcript",
    "interrupted",
    "generation_complete",
    "turn_complete",
    "provider_idle",
    "usage",
    "stage_updated",
    "user_intent",
    "context_update_requires_reconnect",
    "error",
    "closed",
]

TranscriptMode = Literal["delta", "revision", "final"]


def _percentile(sorted_vals: list[int], pct: float) -> int | None:
    if not sorted_vals:
        return None
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    rank = max(0, min(len(sorted_vals) - 1, math.ceil((pct / 100.0) * len(sorted_vals)) - 1))
    return sorted_vals[rank]


def summarize_latency_samples(samples: list[int]) -> dict[str, int | None]:
    """Calcula conteo, promedio y percentiles p50/p95 cuando existen muestras suficientes."""
    if not samples:
        return {"count": 0, "avg_ms": None, "p50_ms": None, "p95_ms": None}
    sorted_vals = sorted(samples)
    avg_val = round(sum(sorted_vals) / len(sorted_vals))
    return {
        "count": len(sorted_vals),
        "avg_ms": avg_val,
        "p50_ms": _percentile(sorted_vals, 50.0) if len(sorted_vals) >= 2 else None,
        "p95_ms": _percentile(sorted_vals, 95.0) if len(sorted_vals) >= 3 else None,
    }


def _empty_usage_dict() -> dict[str, int]:
    return {
        "prompt_tokens": 0,
        "response_tokens": 0,
        "total_tokens": 0,
        "cached_tokens": 0,
        "thoughts_tokens": 0,
    }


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
    silence_duration_ms: int = 1800
    kickoff_prompt: str | None = None
    context_prep_ms: int | None = None
    academic_session_id: str | None = None
    initial_stage: str | None = None


@dataclass(frozen=True)
class LiveServerEvent:
    """Evento normalizado emitido por el proveedor Live hacia el puente WebSocket."""

    type: LiveEventType
    audio_bytes: bytes | None = None
    sample_rate: int = 24000
    text: str | None = None
    is_final: bool = False
    transcript_mode: TranscriptMode | None = None
    usage: dict[str, int] | None = None
    model_used: str | None = None
    error_code: str | None = None
    error_message: str | None = None


@dataclass
class AuraV2LiveSessionMetrics:
    """Métricas operativas de latencia, turnos separados, interrupciones y consumo."""

    model_used: str = ""
    voice_used: str = ""
    academic_session_id: str | None = None
    context_prep_ms: int | None = None
    connection_ms: int | None = None
    first_audio_received_ms: int | None = None
    first_audio_played_ms: int | None = None
    first_audio_received_samples_ms: list[int] = field(default_factory=list)
    first_audio_played_samples_ms: list[int] = field(default_factory=list)
    user_turns_count: int = 0
    aura_turns_count: int = 0
    provider_turn_events: int = 0
    interruptions_count: int = 0
    usage_mode: str = "unknown"
    last_usage: dict[str, int] = field(default_factory=_empty_usage_dict)
    usage: dict[str, int] = field(default_factory=_empty_usage_dict)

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
            "received_latency_stats": summarize_latency_samples(self.first_audio_received_samples_ms),
            "played_latency_stats": summarize_latency_samples(self.first_audio_played_samples_ms),
            "user_turns_count": self.user_turns_count,
            "aura_turns_count": self.aura_turns_count,
            "provider_turn_events": self.provider_turn_events,
            # Alias retrocompatible: representa respuestas de AURA (no eventos técnicos).
            "turns_completed": self.aura_turns_count,
            "interruptions_count": self.interruptions_count,
            "usage_mode": self.usage_mode,
            "last_usage": dict(self.last_usage),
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

    async def update_context(self, system_instruction: str) -> bool:
        """Actualiza las instrucciones de contexto en caliente si el proveedor lo soporta."""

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
