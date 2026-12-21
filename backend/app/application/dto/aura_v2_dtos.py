"""DTOs de entrada y salida de la capa de aplicación para TutoIA V2."""
from collections.abc import Mapping
from dataclasses import dataclass, field


@dataclass(frozen=True)
class SynthesizeV2SpeechCommand:
    """Comando para sintetizar un guion autorizado de AURA en V2."""

    script_id: str
    params: Mapping[str, str] = field(default_factory=dict)
    client_key: str = "anonymous"


@dataclass(frozen=True)
class SynthesizeV2SpeechResult:
    """Audio sintetizado y metadatos operativos no sensibles del turno de voz V2."""

    script_id: str
    audio_bytes: bytes
    mime_type: str
    model_used: str
    fallback_reason: str | None
    latency_ms: int
