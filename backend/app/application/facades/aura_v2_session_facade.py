"""Fachada de aplicación para sesiones de sustentación de TutoIA V2."""
from uuid import UUID

from app.application.dto.aura_v2_dtos import SynthesizeV2SpeechResult
from app.application.dto.aura_v2_session_dtos import (
    CreateV2DefenseSessionCommand,
    V2DefenseSessionView,
)
from app.application.use_cases.create_v2_defense_session import CreateV2DefenseSessionUseCase
from app.application.use_cases.get_v2_defense_session import GetV2DefenseSessionUseCase
from app.application.use_cases.synthesize_v2_session_speech import (
    SynthesizeV2SessionSpeechUseCase,
)


class AuraV2SessionFacade:
    """Punto de entrada de la capa de aplicación para sesiones V2."""

    def __init__(
        self,
        create_uc: CreateV2DefenseSessionUseCase,
        get_uc: GetV2DefenseSessionUseCase,
        speech_uc: SynthesizeV2SessionSpeechUseCase,
    ) -> None:
        self._create_uc = create_uc
        self._get_uc = get_uc
        self._speech_uc = speech_uc

    def create_session(self, cmd: CreateV2DefenseSessionCommand) -> V2DefenseSessionView:
        """Crea o recupera idempotentemente una sesión de sustentación V2."""
        return self._create_uc.execute(cmd)

    def get_session(self, session_id: UUID) -> V2DefenseSessionView:
        """Consulta una sesión de sustentación V2 aislada de V1."""
        return self._get_uc.execute(session_id)

    async def synthesize_active_question_async(
        self,
        session_id: UUID,
        client_key: str,
    ) -> SynthesizeV2SpeechResult:
        """Sintetiza la pregunta activa persistida en BD para la sesión V2 indicada."""
        return await self._speech_uc.execute_async(session_id, client_key)
