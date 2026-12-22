"""Fachada de aplicación para sesiones de sustentación de TutoIA V2."""
from typing import BinaryIO
from uuid import UUID

from app.application.dto.aura_v2_dtos import SynthesizeV2SpeechResult
from app.application.dto.aura_v2_results_dtos import V2DefenseResultsView
from app.application.dto.aura_v2_session_dtos import (
    CreateV2DefenseSessionCommand,
    V2DefenseSessionView,
)
from app.application.dto.aura_v2_turn_dtos import (
    SubmitV2TurnCommand,
    V2TurnSubmissionView,
)
from app.application.use_cases.create_v2_defense_session import CreateV2DefenseSessionUseCase
from app.application.use_cases.get_v2_defense_results import GetV2DefenseResultsUseCase
from app.application.use_cases.get_v2_defense_session import GetV2DefenseSessionUseCase
from app.application.use_cases.submit_v2_defense_turn import SubmitV2DefenseTurnUseCase
from app.application.use_cases.synthesize_v2_session_speech import (
    SynthesizeV2SessionSpeechUseCase,
)
from app.application.use_cases.transcribe_v2_answer import TranscribeV2AnswerUseCase, V2AnswerTranscript


class AuraV2SessionFacade:
    """Punto de entrada de la capa de aplicación para sesiones V2."""

    def __init__(
        self,
        create_uc: CreateV2DefenseSessionUseCase,
        get_uc: GetV2DefenseSessionUseCase,
        speech_uc: SynthesizeV2SessionSpeechUseCase,
        transcribe_uc: TranscribeV2AnswerUseCase,
        submit_turn_uc: SubmitV2DefenseTurnUseCase,
        get_results_uc: GetV2DefenseResultsUseCase,
    ) -> None:
        self._create_uc = create_uc
        self._get_uc = get_uc
        self._speech_uc = speech_uc
        self._transcribe_uc = transcribe_uc
        self._submit_turn_uc = submit_turn_uc
        self._get_results_uc = get_results_uc

    def get_results(self, session_id: UUID) -> V2DefenseResultsView:
        """Consulta en solo lectura los resultados finales consolidados de una sesión V2."""
        return self._get_results_uc.execute(session_id)

    async def synthesize_closing_speech_async(
        self,
        session_id: UUID,
        client_key: str,
    ) -> SynthesizeV2SpeechResult:
        """Sintetiza el mensaje de cierre persistido de una sesión V2 completada."""
        return await self._speech_uc.execute_closing_async(session_id, client_key)

    def submit_turn(self, cmd: SubmitV2TurnCommand) -> V2TurnSubmissionView:
        """Evalúa una respuesta textual transcrita y avanza el estado de la sesión V2."""
        return self._submit_turn_uc.execute(cmd)

    def transcribe_answer(
        self, *, session_id: UUID, question_index: int, is_follow_up: bool,
        stream: BinaryIO, content_type: str, client_key: str,
    ) -> V2AnswerTranscript:
        return self._transcribe_uc.execute(
            session_id=session_id, question_index=question_index, is_follow_up=is_follow_up,
            stream=stream, content_type=content_type, client_key=client_key,
        )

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
