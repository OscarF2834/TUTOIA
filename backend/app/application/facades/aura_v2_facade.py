"""Fachada de aplicación para la experiencia conversacional independiente TutoIA V2."""
from app.application.dto.aura_v2_dtos import (
    SynthesizeV2SpeechCommand,
    SynthesizeV2SpeechResult,
)
from app.application.use_cases.synthesize_v2_speech import SynthesizeV2SpeechUseCase


class AuraV2Facade:
    """Punto de entrada unificado de la capa de aplicación para endpoints V2."""

    def __init__(self, speech_uc: SynthesizeV2SpeechUseCase) -> None:
        self._speech_uc = speech_uc

    def synthesize_speech(self, cmd: SynthesizeV2SpeechCommand) -> SynthesizeV2SpeechResult:
        """Sintetiza un guion autorizado del catálogo V2 (modo síncrono)."""
        return self._speech_uc.execute(cmd)

    async def synthesize_speech_async(
        self,
        cmd: SynthesizeV2SpeechCommand,
    ) -> SynthesizeV2SpeechResult:
        """Sintetiza un guion autorizado en modo asíncrono con cancelación cooperativa."""
        return await self._speech_uc.execute_async(cmd)
